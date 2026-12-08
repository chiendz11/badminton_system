import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { Prisma } from "../../../generated/client";
import { calendarDate } from "../../common/domain/calendar";
import { paymentBookingLock } from "../../common/domain/payment";
import {
  effectivePassStatus,
  passEligibilityReasons,
  passExpiresAt,
} from "../../common/domain/pass";
import { fingerprint } from "../../common/domain/selections";
import { idempotencyKey } from "../../common/http/idempotency-key";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import { Tx } from "../../infrastructure/database/booking-records";
import { BookingTransactions } from "../../infrastructure/database/booking-transactions.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { OutboxService } from "../../infrastructure/outbox/outbox.service";
import { IdentityClientService } from "../internal/identity-client.service";
import {
  CreatePassPostDto,
  InterestListDto,
  PassPostListDto,
  TransferPassPostDto,
  UpdatePassPostDto,
} from "./dto/pass-post.dto";

const postInclude = {
  booking: { include: { reservation: { include: { center: true } } } },
  _count: { select: { interests: true } },
} satisfies Prisma.PassPostInclude;
type PostRow = Prisma.PassPostGetPayload<{ include: typeof postInclude }>;
type SnapshotSelection = {
  courtId: string;
  courtName: string;
  slots: number[];
  price: number;
};

const EXPIRED_MESSAGE =
  "Bài pass đã hết hạn (đóng trước giờ chơi 60 phút), vui lòng tải lại";

function encodeCursor(createdAt: Date, id: string) {
  return Buffer.from(JSON.stringify([createdAt.toISOString(), id])).toString(
    "base64url",
  );
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === "string" &&
      typeof value[1] === "string" &&
      value[1].length <= 128 &&
      Number.isFinite(Date.parse(value[0]))
    )
      return { createdAt: new Date(value[0]), id: value[1] };
  } catch {
    // fall through
  }
  throw new BadRequestException("Cursor không hợp lệ");
}

@Injectable()
export class PassPostsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingTransactions)
    private readonly transactions: BookingTransactions,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(IdentityClientService)
    private readonly identity: IdentityClientService,
  ) {}

  /** ACTIVE posts past their cutoff are reported as EXPIRED before the worker runs. */
  effectiveStatus(post: { status: string; expiresAt: Date }) {
    return effectivePassStatus(post, this.clock.now());
  }

  private view(post: PostRow, viewerInterested?: boolean) {
    const res = post.booking.reservation;
    const selections = (res.selections as unknown as SnapshotSelection[]).map(
      (s) => ({
        courtId: s.courtId,
        courtName: s.courtName,
        slots: [...s.slots].sort((a, b) => a - b),
        price: s.price,
      }),
    );
    return {
      id: post.id,
      bookingId: post.bookingId,
      sellerUserId: post.sellerUserId,
      resalePrice: post.resalePrice,
      currency: "VND" as const,
      status: this.effectiveStatus(post),
      expiresAt: post.expiresAt.toISOString(),
      version: post.version,
      ...(post.description ? { description: post.description } : {}),
      createdAt: post.createdAt.toISOString(),
      interestCount: post._count.interests,
      ...(viewerInterested === undefined ? {} : { viewerInterested }),
      bookingSnapshot: {
        centerId: res.centerId,
        centerName: res.center.name,
        date: res.date,
        selections,
        originalPrice: res.totalPrice,
        currency: "VND" as const,
      },
    };
  }

  private async findPost(id: string) {
    const post = await this.prisma.passPost.findUnique({
      where: { id },
      select: { id: true, centerId: true },
    });
    if (!post) throw new NotFoundException("Không tìm thấy bài pass");
    return post;
  }

  private async readView(id: string, actor?: Actor) {
    const post = await this.prisma.passPost.findUniqueOrThrow({
      where: { id },
      include: postInclude,
    });
    const interested = actor
      ? Boolean(
          await this.prisma.passInterest.findUnique({
            where: { postId_userId: { postId: id, userId: actor.userId } },
            select: { postId: true },
          }),
        )
      : undefined;
    return this.view(post, interested);
  }

  /** CAS ACTIVE→EXPIRED inside an already locked transaction. */
  private async expireInTx(tx: Tx, post: { id: string; version: number }) {
    const updated = await tx.passPost.updateMany({
      where: {
        id: post.id,
        status: "ACTIVE",
        version: post.version,
        expiresAt: { lte: this.clock.now() },
      },
      data: {
        status: "EXPIRED",
        version: { increment: 1 },
        closedAt: this.clock.now(),
      },
    });
    if (updated.count === 1)
      await this.outbox.recordPassClosed(tx, {
        postId: post.id,
        status: "EXPIRED",
      });
    return updated.count === 1;
  }

  async list(query: PassPostListDto, actor?: Actor) {
    if (query.date) calendarDate(query.date);
    const privateScope =
      query.mine === "true" || (query.status && query.status !== "ACTIVE");
    if (privateScope && !actor)
      throw new UnauthorizedException(
        "Vui lòng đăng nhập để xem bài pass của bạn",
      );
    const now = this.clock.now();
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
    const statusFilter: Prisma.PassPostWhereInput = privateScope
      ? query.status === "ACTIVE"
        ? { status: "ACTIVE", expiresAt: { gt: now } }
        : query.status === "EXPIRED"
          ? {
              OR: [
                { status: "EXPIRED" },
                { status: "ACTIVE", expiresAt: { lte: now } },
              ],
            }
          : query.status
            ? { status: query.status }
            : {}
      : { status: "ACTIVE", expiresAt: { gt: now } };
    const where: Prisma.PassPostWhereInput = {
      AND: [
        statusFilter,
        privateScope ? { sellerUserId: actor!.userId } : {},
        query.centerId ? { centerId: query.centerId } : {},
        query.date ? { bookingDate: query.date } : {},
        cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {},
      ],
    };
    const rows = await this.prisma.passPost.findMany({
      where,
      include: postInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    let interested = new Set<string>();
    if (actor && page.length)
      interested = new Set(
        (
          await this.prisma.passInterest.findMany({
            where: {
              userId: actor.userId,
              postId: { in: page.map((p) => p.id) },
            },
            select: { postId: true },
          })
        ).map((i) => i.postId),
      );
    const last = page[page.length - 1];
    return {
      items: page.map((p) =>
        this.view(p, actor ? interested.has(p.id) : undefined),
      ),
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor(last.createdAt, last.id)
          : null,
    };
  }

  async get(id: string, actor?: Actor) {
    await this.findPost(id);
    return this.readView(id, actor);
  }

  async eligibility(actor: Actor, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { reservation: true },
    });
    if (!booking) throw new NotFoundException("Không tìm thấy booking");
    const hasActivePost =
      booking.ownerUserId === actor.userId &&
      (await this.prisma.passPost.count({
        where: {
          bookingId,
          status: "ACTIVE",
          expiresAt: { gt: this.clock.now() },
        },
      })) > 0;
    const reasons = passEligibilityReasons({
      actorUserId: actor.userId,
      ownerUserId: booking.ownerUserId,
      bookingStatus: booking.status,
      date: booking.reservation.date,
      selections: booking.reservation.selections,
      hasActivePost,
      now: this.clock.now(),
    });
    return { bookingId, eligible: reasons.length === 0, reasons };
  }

  async create(actor: Actor, data: CreatePassPostDto, key?: string) {
    const idem = idempotencyKey(key);
    const description = data.description?.trim() || null;
    const hash = fingerprint({
      bookingId: data.bookingId,
      resalePrice: data.resalePrice,
      description,
    });
    const initial = await this.prisma.booking.findUnique({
      where: { id: data.bookingId },
      include: { reservation: { select: { centerId: true } } },
    });
    if (!initial) throw new NotFoundException("Không tìm thấy booking");
    const result = await this.transactions.run("pass_create", async (tx) => {
      await this.transactions.lock(tx, `pass-create:${actor.userId}:${idem}`);
      await this.transactions.lock(tx, initial.reservation.centerId);
      const existing = await tx.passPost.findUnique({
        where: {
          sellerUserId_idempotencyKey: {
            sellerUserId: actor.userId,
            idempotencyKey: idem,
          },
        },
      });
      if (existing) {
        if (existing.fingerprint !== hash)
          throw new ConflictException(
            "Idempotency-Key đã được dùng cho nội dung khác",
          );
        return { id: existing.id, created: false };
      }
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: data.bookingId },
        include: { reservation: true },
      });
      if (booking.ownerUserId !== actor.userId)
        throw new ForbiddenException("Chỉ chủ booking hiện tại được đăng pass");
      if (booking.status !== "CONFIRMED")
        throw new ConflictException(
          "Booking không còn ở trạng thái đã xác nhận",
        );
      const expiresAt = passExpiresAt(
        booking.reservation.date,
        booking.reservation.selections,
      );
      if (!expiresAt || expiresAt <= this.clock.now())
        throw new ConflictException(
          "Đã quá hạn đăng pass (chỉ đăng trước giờ chơi ít nhất 60 phút)",
        );
      const active = await tx.passPost.findFirst({
        where: { bookingId: booking.id, status: "ACTIVE" },
        select: { id: true },
      });
      if (active)
        throw new ConflictException("Booking này đã có bài pass đang mở");
      const post = await tx.passPost.create({
        data: {
          bookingId: booking.id,
          centerId: booking.reservation.centerId,
          bookingDate: booking.reservation.date,
          sellerUserId: actor.userId,
          resalePrice: data.resalePrice,
          description,
          expiresAt,
          idempotencyKey: idem,
          fingerprint: hash,
        },
      });
      await this.outbox.recordPassCreated(tx, {
        postId: post.id,
        bookingId: booking.id,
        sellerUserId: actor.userId,
        expiresAt: expiresAt.toISOString(),
      });
      return { id: post.id, created: true };
    });
    if (result.created)
      this.telemetry.event("pass_created", {
        postId: result.id,
        bookingId: data.bookingId,
        actorId: actor.userId,
      });
    return this.readView(result.id, actor);
  }

  async cancel(actor: Actor, id: string) {
    const initial = await this.findPost(id);
    const outcome = await this.transactions.run("pass_cancel", async (tx) => {
      await this.transactions.lock(tx, initial.centerId);
      const post = await tx.passPost.findUniqueOrThrow({ where: { id } });
      if (post.sellerUserId !== actor.userId)
        throw new ForbiddenException("Chỉ người đăng được hủy bài pass");
      if (post.status === "CANCELLED") return "replay" as const;
      if (post.status === "ACTIVE" && post.expiresAt <= this.clock.now()) {
        await this.expireInTx(tx, post);
        return "expired" as const;
      }
      if (post.status !== "ACTIVE")
        throw new ConflictException(
          post.status === "SOLD"
            ? "Bài pass đã chuyển nhượng, không thể hủy"
            : "Bài pass đã hết hạn, không thể hủy",
        );
      const updated = await tx.passPost.updateMany({
        where: { id, status: "ACTIVE", version: post.version },
        data: {
          status: "CANCELLED",
          version: { increment: 1 },
          closedAt: this.clock.now(),
        },
      });
      if (updated.count !== 1)
        throw new ConflictException("Bài pass vừa thay đổi, vui lòng tải lại");
      await this.outbox.recordPassClosed(tx, {
        postId: id,
        status: "CANCELLED",
      });
      return "cancelled" as const;
    });
    if (outcome === "expired")
      throw new ConflictException("Bài pass đã hết hạn, không thể hủy");
  }

  /**
   * Seller edits price/description of an ACTIVE post. Same centre lock and
   * version CAS as cancel/transfer, so an edit never interleaves with them:
   * whichever commits first wins and the other sees the new state.
   * No outbox event: contracts/events has no pass-updated type.
   */
  async update(actor: Actor, id: string, data: UpdatePassPostDto) {
    const changes: { resalePrice?: number; description?: string | null } = {};
    if (data.resalePrice !== undefined) changes.resalePrice = data.resalePrice;
    if (data.description !== undefined)
      changes.description = data.description.trim() || null;
    if (!Object.keys(changes).length)
      throw new BadRequestException("Cần có giá pass hoặc ghi chú để cập nhật");
    const initial = await this.findPost(id);
    const outcome = await this.transactions.run("pass_update", async (tx) => {
      await this.transactions.lock(tx, initial.centerId);
      const post = await tx.passPost.findUniqueOrThrow({ where: { id } });
      if (post.sellerUserId !== actor.userId)
        throw new ForbiddenException("Chỉ người đăng được sửa bài pass");
      if (post.status === "ACTIVE" && post.expiresAt <= this.clock.now()) {
        await this.expireInTx(tx, post);
        return "expired" as const;
      }
      if (post.status !== "ACTIVE")
        throw new ConflictException(
          post.status === "SOLD"
            ? "Bài pass đã chuyển nhượng, không thể sửa"
            : "Bài pass không còn mở, không thể sửa",
        );
      const unchanged =
        (changes.resalePrice === undefined ||
          changes.resalePrice === post.resalePrice) &&
        (changes.description === undefined ||
          changes.description === post.description);
      if (unchanged) return "unchanged" as const;
      const updated = await tx.passPost.updateMany({
        where: { id, status: "ACTIVE", version: post.version },
        data: { ...changes, version: { increment: 1 } },
      });
      if (updated.count !== 1)
        throw new ConflictException("Bài pass vừa thay đổi, vui lòng tải lại");
      return "updated" as const;
    });
    if (outcome === "expired") throw new ConflictException(EXPIRED_MESSAGE);
    if (outcome === "updated")
      this.telemetry.event("pass_updated", {
        postId: id,
        actorId: actor.userId,
      });
    return this.readView(id, actor);
  }

  async addInterest(actor: Actor, id: string) {
    const initial = await this.findPost(id);
    const outcome = await this.transactions.run("pass_interest", async (tx) => {
      await this.transactions.lock(tx, initial.centerId);
      const post = await tx.passPost.findUniqueOrThrow({ where: { id } });
      if (post.sellerUserId === actor.userId)
        throw new ForbiddenException(
          "Không thể quan tâm bài pass của chính mình",
        );
      if (post.status === "ACTIVE" && post.expiresAt <= this.clock.now()) {
        await this.expireInTx(tx, post);
        return "expired" as const;
      }
      if (post.status !== "ACTIVE")
        throw new ConflictException("Bài pass không còn mở");
      const inserted = await tx.passInterest.createMany({
        data: [
          {
            postId: id,
            userId: actor.userId,
            displayName: (actor.name || actor.userId).slice(0, 150),
          },
        ],
        skipDuplicates: true,
      });
      // Announce only the first time this person is interested in this
      // post; toggling interest off and on again stays silent.
      const firstTime =
        inserted.count === 1 &&
        (
          await tx.passInterestNotice.createMany({
            data: [{ postId: id, userId: actor.userId }],
            skipDuplicates: true,
          })
        ).count === 1;
      if (firstTime)
        await this.outbox.recordPassInterestAdded(tx, {
          postId: id,
          sellerUserId: post.sellerUserId,
          buyerUserId: actor.userId,
        });
      return "ok" as const;
    });
    if (outcome === "expired") throw new ConflictException(EXPIRED_MESSAGE);
  }

  /**
   * Same rules as addInterest: only an open post can change its roster, so
   * the list of interested people of a SOLD/CANCELLED/EXPIRED post is kept.
   */
  async removeInterest(actor: Actor, id: string) {
    const initial = await this.findPost(id);
    const outcome = await this.transactions.run(
      "pass_interest_remove",
      async (tx) => {
        await this.transactions.lock(tx, initial.centerId);
        const post = await tx.passPost.findUniqueOrThrow({ where: { id } });
        if (post.status === "ACTIVE" && post.expiresAt <= this.clock.now()) {
          await this.expireInTx(tx, post);
          return "expired" as const;
        }
        if (post.status !== "ACTIVE")
          throw new ConflictException("Bài pass không còn mở");
        await tx.passInterest.deleteMany({
          where: { postId: id, userId: actor.userId },
        });
        return "ok" as const;
      },
    );
    if (outcome === "expired") throw new ConflictException(EXPIRED_MESSAGE);
  }

  async interests(actor: Actor, id: string, query: InterestListDto) {
    const post = await this.prisma.passPost.findUnique({
      where: { id },
      select: { sellerUserId: true },
    });
    if (!post) throw new NotFoundException("Không tìm thấy bài pass");
    if (post.sellerUserId !== actor.userId)
      throw new ForbiddenException(
        "Chỉ người đăng xem được danh sách quan tâm",
      );
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
    const rows = await this.prisma.passInterest.findMany({
      where: {
        postId: id,
        ...(cursor
          ? {
              OR: [
                { createdAt: { gt: cursor.createdAt } },
                { createdAt: cursor.createdAt, userId: { gt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((row) => ({
        userId: row.userId,
        displayName: row.displayName,
        createdAt: row.createdAt.toISOString(),
      })),
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor(last.createdAt, last.userId)
          : null,
    };
  }

  private async transferReplay(
    actorId: string,
    idem: string,
    hash: string,
    tx: Tx | PrismaService = this.prisma,
  ) {
    const existing = await tx.passTransfer.findUnique({
      where: {
        fromUserId_idempotencyKey: {
          fromUserId: actorId,
          idempotencyKey: idem,
        },
      },
    });
    if (!existing) return null;
    if (existing.fingerprint !== hash)
      throw new ConflictException(
        "Idempotency-Key đã được dùng cho nội dung khác",
      );
    return existing;
  }

  private transferView(row: {
    id: string;
    postId: string;
    bookingId: string;
    fromUserId: string;
    toUserId: string;
    createdAt: Date;
  }) {
    return {
      transferId: row.id,
      postId: row.postId,
      bookingId: row.bookingId,
      fromUserId: row.fromUserId,
      toUserId: row.toUserId,
      transferredAt: row.createdAt.toISOString(),
      postStatus: "SOLD" as const,
    };
  }

  async transfer(
    actor: Actor,
    id: string,
    data: TransferPassPostDto,
    key?: string,
  ) {
    const idem = idempotencyKey(key);
    const receiverUserId = data.receiverUserId.trim();
    if (!receiverUserId)
      throw new BadRequestException("Cần chọn người nhận chuyển nhượng");
    const hash = fingerprint({ postId: id, receiverUserId });
    const initial = await this.prisma.passPost.findUnique({
      where: { id },
      select: { centerId: true, sellerUserId: true },
    });
    if (!initial) throw new NotFoundException("Không tìm thấy bài pass");
    if (initial.sellerUserId !== actor.userId)
      throw new ForbiddenException("Chỉ người đăng được chuyển nhượng booking");
    const replay = await this.transferReplay(actor.userId, idem, hash);
    if (replay) return this.transferView(replay);
    if (receiverUserId === actor.userId)
      throw new BadRequestException("Không thể chuyển nhượng cho chính mình");
    let receiver;
    try {
      receiver = await this.identity.account(receiverUserId);
    } catch (error) {
      if (error instanceof UnauthorizedException)
        throw new BadRequestException("Người nhận không tồn tại");
      throw error;
    }
    if (!receiver.isActive)
      throw new ConflictException("Tài khoản người nhận đang bị khóa");

    const outcome = await this.transactions.run("pass_transfer", async (tx) => {
      await this.transactions.lock(tx, `pass-transfer:${actor.userId}:${idem}`);
      await this.transactions.lock(tx, initial.centerId);
      const again = await this.transferReplay(actor.userId, idem, hash, tx);
      if (again) return { kind: "done" as const, transfer: again };
      const post = await tx.passPost.findUniqueOrThrow({ where: { id } });
      if (post.sellerUserId !== actor.userId)
        throw new ForbiddenException(
          "Chỉ người đăng được chuyển nhượng booking",
        );
      if (post.status === "ACTIVE" && post.expiresAt <= this.clock.now()) {
        await this.expireInTx(tx, post);
        return { kind: "expired" as const };
      }
      if (post.status !== "ACTIVE")
        throw new ConflictException(
          post.status === "SOLD"
            ? "Bài pass đã được chuyển nhượng"
            : "Bài pass không còn mở",
        );
      const interest = await tx.passInterest.findUnique({
        where: { postId_userId: { postId: id, userId: receiverUserId } },
      });
      if (!interest)
        throw new ConflictException("Người nhận chưa quan tâm bài pass này");
      const sold = await tx.passPost.updateMany({
        where: { id, status: "ACTIVE", version: post.version },
        data: {
          status: "SOLD",
          version: { increment: 1 },
          closedAt: this.clock.now(),
        },
      });
      if (sold.count !== 1)
        throw new ConflictException("Bài pass vừa thay đổi, vui lòng tải lại");
      const moved = await tx.booking.updateMany({
        where: {
          id: post.bookingId,
          status: "CONFIRMED",
          ownerUserId: actor.userId,
        },
        data: {
          ownerUserId: receiverUserId,
          ownerUserName: interest.displayName,
          hiddenAt: null,
        },
      });
      if (moved.count !== 1)
        throw new ConflictException(
          "Booking đã thay đổi chủ hoặc trạng thái, không thể chuyển nhượng",
        );
      // The seller's open checkout links die with the ownership: the new
      // owner can check out at once, and a late payment on an old link finds
      // an EXPIRED attempt and goes to reconciliation (never marks the
      // booking paid for the seller). Taken under the booking's payment lock
      // so it cannot interleave with a webhook or a checkout.
      await this.transactions.lock(tx, paymentBookingLock(post.bookingId));
      await tx.paymentAttempt.updateMany({
        where: { bookingId: post.bookingId, status: "PENDING" },
        data: { status: "EXPIRED" },
      });
      // Reminders already sent belonged to the seller; let the new owner get theirs.
      await tx.bookingReminder.deleteMany({
        where: { bookingId: post.bookingId },
      });
      const transfer = await tx.passTransfer.create({
        data: {
          postId: id,
          bookingId: post.bookingId,
          fromUserId: actor.userId,
          toUserId: receiverUserId,
          idempotencyKey: idem,
          fingerprint: hash,
          createdAt: this.clock.now(),
        },
      });
      await this.outbox.recordPassTransferred(tx, {
        transferId: transfer.id,
        postId: id,
        bookingId: post.bookingId,
        fromUserId: actor.userId,
        toUserId: receiverUserId,
      });
      return { kind: "created" as const, transfer };
    });
    if (outcome.kind === "expired")
      throw new ConflictException(EXPIRED_MESSAGE);
    if (outcome.kind === "created")
      this.telemetry.event("pass_transferred", {
        postId: id,
        bookingId: outcome.transfer.bookingId,
        actorId: actor.userId,
      });
    return this.transferView(outcome.transfer);
  }

  /** Worker entry point: ACTIVE posts whose cutoff passed → EXPIRED + pass-closed. */
  async expireDue(limit = 100) {
    const due = await this.prisma.passPost.findMany({
      where: { status: "ACTIVE", expiresAt: { lte: this.clock.now() } },
      select: { id: true, centerId: true },
      orderBy: { expiresAt: "asc" },
      take: limit,
    });
    let expired = 0;
    for (const item of due) {
      const done = await this.transactions.run("pass_expire", async (tx) => {
        await this.transactions.lock(tx, item.centerId);
        const post = await tx.passPost.findUniqueOrThrow({
          where: { id: item.id },
        });
        return this.expireInTx(tx, post);
      });
      if (done) expired++;
    }
    if (expired) this.telemetry.event("pass_expired", {}, expired);
    return expired;
  }

  async internalView(id: string) {
    const post = await this.prisma.passPost.findUnique({
      where: { id },
      select: {
        id: true,
        bookingId: true,
        sellerUserId: true,
        status: true,
        expiresAt: true,
      },
    });
    if (!post) throw new NotFoundException("Không tìm thấy bài pass");
    return {
      id: post.id,
      bookingId: post.bookingId,
      sellerUserId: post.sellerUserId,
      status: this.effectiveStatus(post),
      expiresAt: post.expiresAt.toISOString(),
    };
  }
}
