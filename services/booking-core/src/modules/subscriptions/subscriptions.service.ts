import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Prisma } from "../../../generated/client";
import { assertCenterManager } from "../../common/auth/center-access";
import { fingerprint } from "../../common/domain/selections";
import {
  canPublishCenter,
  computeRenewalWindow,
  SUBSCRIPTION_INVOICE_TTL_SECONDS,
  subscriptionPayosDescription,
} from "../../common/domain/subscription";
import { idempotencyKey } from "../../common/http/idempotency-key";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import { BookingTransactions } from "../../infrastructure/database/booking-transactions.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { OutboxService } from "../../infrastructure/outbox/outbox.service";
import {
  PAYMENT_PROVIDER,
  PaymentOrderCodeTaken,
  PaymentProvider,
  PaymentProviderUnavailable,
} from "../payments/payment-provider";
import {
  CreateSubscriptionPlanDto,
  ListSubscriptionPlansDto,
  ListSubscriptionsDto,
  SubscriptionCheckoutDto,
  UpdateSubscriptionPlanDto,
} from "./dto/subscription.dto";

const ORDER_CODE_ATTEMPTS = 3;

async function nextOrderCode(client: {
  $queryRaw: PrismaService["$queryRaw"];
}): Promise<bigint> {
  const [{ next }] = await client.$queryRaw<{ next: bigint }[]>`
    SELECT (floor(extract(epoch FROM clock_timestamp()))::bigint * 1000
      + nextval('"PaymentAttempt_orderCode_seq"') % 1000) AS next`;
  return next;
}

@Injectable()
export class SubscriptionsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingTransactions)
    private readonly transactions: BookingTransactions,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  private serializeInvoice<
    T extends {
      providerOrderCode: bigint;
      expiresAt: Date;
      paidAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
    },
  >(invoice: T) {
    return {
      ...invoice,
      providerOrderCode: Number(invoice.providerOrderCode),
      expiresAt: invoice.expiresAt.toISOString(),
      paidAt: invoice.paidAt?.toISOString() ?? null,
      createdAt: invoice.createdAt.toISOString(),
      updatedAt: invoice.updatedAt.toISOString(),
    };
  }

  async listPlans(query: ListSubscriptionPlansDto, actor?: Actor) {
    const includeInactive =
      query.includeInactive === "true" && actor?.role === "super_admin";
    const items = await this.prisma.subscriptionPlan.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ priceVnd: "asc" }, { durationDays: "asc" }, { code: "asc" }],
    });
    return { items };
  }

  async createPlan(actor: Actor, data: CreateSubscriptionPlanDto) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException("Chỉ Super Admin được tạo gói dịch vụ SaaS");
    }
    const code = data.code.trim().toUpperCase();
    try {
      return await this.prisma.subscriptionPlan.create({
        data: {
          code,
          name: data.name.trim(),
          description: data.description?.trim() ?? "",
          billingCycle: data.billingCycle,
          priceVnd: data.priceVnd,
          durationDays: data.durationDays,
          maxCourts: data.maxCourts ?? null,
          isActive: data.isActive ?? true,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException(`Mã gói ${code} đã tồn tại`);
      }
      throw error;
    }
  }

  async updatePlan(actor: Actor, id: string, data: UpdateSubscriptionPlanDto) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException(
        "Chỉ Super Admin được chỉnh sửa gói dịch vụ SaaS",
      );
    }
    const existing = await this.prisma.subscriptionPlan.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException("Không tìm thấy gói dịch vụ SaaS");
    }
    return this.prisma.subscriptionPlan.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.description !== undefined
          ? { description: data.description.trim() }
          : {}),
        ...(data.priceVnd !== undefined ? { priceVnd: data.priceVnd } : {}),
        ...(data.durationDays !== undefined
          ? { durationDays: data.durationDays }
          : {}),
        ...(data.maxCourts !== undefined ? { maxCourts: data.maxCourts } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });
  }

  async listAllSubscriptions(actor: Actor, query: ListSubscriptionsDto) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException(
        "Chỉ Super Admin được xem danh sách thuê bao cơ sở",
      );
    }
    const where: Prisma.CenterSubscriptionWhereInput = {
      ...(query.status ? { status: query.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.centerSubscription.findMany({
        where,
        include: {
          plan: true,
          center: {
            select: {
              id: true,
              name: true,
              address: true,
              phone: true,
              managerId: true,
              isActive: true,
            },
          },
          invoices: {
            orderBy: { createdAt: "desc" },
            take: 3,
          },
        },
        orderBy: [{ endsAt: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.centerSubscription.count({ where }),
    ]);
    return {
      items: items.map((item) => ({
        ...item,
        invoices: item.invoices.map((inv) => this.serializeInvoice(inv)),
      })),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async getCenterSubscription(actor: Actor, centerId: string) {
    const center = await this.prisma.center.findUnique({
      where: { id: centerId },
      include: {
        paymentConfig: true,
        subscription: { include: { plan: true } },
      },
    });
    if (!center) {
      throw new NotFoundException("Không tìm thấy trung tâm");
    }
    assertCenterManager(actor, center);
    const invoices = await this.prisma.subscriptionInvoice.findMany({
      where: { centerId },
      include: { plan: true },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    const publishReadiness = canPublishCenter({
      paymentConfig: center.paymentConfig,
      subscription: center.subscription,
      now: this.clock.now(),
    });
    return {
      center: {
        id: center.id,
        name: center.name,
        isActive: center.isActive,
      },
      subscription: center.subscription,
      invoices: invoices.map((inv) => this.serializeInvoice(inv)),
      publishReadiness,
    };
  }

  async checkout(
    actor: Actor,
    centerId: string,
    data: SubscriptionCheckoutDto,
    rawIdemKey?: string,
  ) {
    const idem = idempotencyKey(rawIdemKey);
    if (!data.planId && !data.planCode) {
      throw new BadRequestException("Vui lòng chọn gói dịch vụ cần thanh toán");
    }

    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: {
        isActive: true,
        ...(data.planId
          ? { id: data.planId }
          : { code: data.planCode?.trim().toUpperCase() }),
      },
    });
    if (!plan) {
      throw new NotFoundException("Không tìm thấy gói dịch vụ SaaS khả dụng");
    }
    if (plan.priceVnd <= 0) {
      throw new BadRequestException(
        "Chỉ có thể thanh toán trực tuyến cho gói dịch vụ trả phí",
      );
    }
    if (!this.provider.isConfigured()) {
      throw new ServiceUnavailableException(
        "Cổng thanh toán PayOS nền tảng chưa được cấu hình",
      );
    }

    const hash = fingerprint({
      centerId,
      planId: plan.id,
      amount: plan.priceVnd,
    });

    const prepared = await this.transactions.run(
      "subscription_checkout_prepare",
      async (tx) => {
        await this.transactions.lock(tx, centerId);
        const center = await tx.center.findUnique({
          where: { id: centerId },
          include: { subscription: true },
        });
        if (!center) {
          throw new NotFoundException("Không tìm thấy trung tâm");
        }
        assertCenterManager(actor, center);

        const now = this.clock.now();
        const existingByKey = await tx.subscriptionInvoice.findUnique({
          where: { userId_idempotencyKey: { userId: actor.userId, idempotencyKey: idem } },
        });
        if (existingByKey) {
          if (existingByKey.fingerprint !== hash) {
            throw new ConflictException(
              "Idempotency-Key đã được dùng cho yêu cầu khác",
            );
          }
          if (existingByKey.checkoutUrl) {
            return { invoice: existingByKey, created: false };
          }
        }

        await tx.subscriptionInvoice.updateMany({
          where: { centerId, status: "PENDING", expiresAt: { lte: now } },
          data: { status: "EXPIRED" },
        });

        const open = await tx.subscriptionInvoice.findFirst({
          where: {
            centerId,
            status: "PENDING",
            expiresAt: { gt: now },
          },
          orderBy: { createdAt: "desc" },
        });
        if (open) {
          if (
            open.userId === actor.userId &&
            open.planId === plan.id &&
            open.checkoutUrl
          ) {
            return { invoice: open, created: false };
          }
          throw new ConflictException(
            "Cơ sở đang có một hóa đơn gia hạn chờ thanh toán, vui lòng hoàn tất hoặc chờ hết hạn",
          );
        }

        let subscription = center.subscription;
        if (!subscription) {
          subscription = await tx.centerSubscription.create({
            data: {
              centerId,
              planId: plan.id,
              status: "PENDING_PAYMENT",
              startsAt: now,
              endsAt: now,
              graceEndsAt: now,
            },
          });
        }

        const expiresAt = new Date(
          now.getTime() + SUBSCRIPTION_INVOICE_TTL_SECONDS * 1000,
        );
        const invoice = await tx.subscriptionInvoice.create({
          data: {
            subscriptionId: subscription.id,
            centerId,
            planId: plan.id,
            userId: actor.userId,
            amount: plan.priceVnd,
            currency: "VND",
            status: "PENDING",
            providerOrderCode: await nextOrderCode(tx),
            expiresAt,
            idempotencyKey: idem,
            fingerprint: hash,
          },
        });
        return { invoice, created: true };
      },
    );

    if (!prepared.created) {
      return {
        invoice: this.serializeInvoice(prepared.invoice),
        checkoutUrl: prepared.invoice.checkoutUrl,
        expiresAt: prepared.invoice.expiresAt.toISOString(),
      };
    }

    let invoice = prepared.invoice;
    let orderCode = Number(invoice.providerOrderCode);
    try {
      let link: Awaited<ReturnType<PaymentProvider["createPaymentLink"]>>;
      for (let tries = 1; ; tries += 1) {
        try {
          link = await this.provider.createPaymentLink({
            orderCode,
            amount: invoice.amount,
            description: subscriptionPayosDescription(orderCode),
            expiresAt: invoice.expiresAt,
          });
          break;
        } catch (error) {
          if (
            !(error instanceof PaymentOrderCodeTaken) ||
            tries >= ORDER_CODE_ATTEMPTS
          ) {
            throw error;
          }
          invoice = await this.prisma.subscriptionInvoice.update({
            where: { id: invoice.id },
            data: { providerOrderCode: await nextOrderCode(this.prisma) },
          });
          orderCode = Number(invoice.providerOrderCode);
        }
      }

      const saved = await this.prisma.subscriptionInvoice.update({
        where: { id: invoice.id },
        data: {
          checkoutUrl: link.checkoutUrl,
          providerPaymentLinkId: link.paymentLinkId,
        },
      });
      this.telemetry.event("subscription_checkout_created", {
        invoiceId: saved.id,
        centerId,
        planId: plan.id,
      });
      return {
        invoice: this.serializeInvoice(saved),
        checkoutUrl: saved.checkoutUrl,
        expiresAt: saved.expiresAt.toISOString(),
      };
    } catch (error) {
      await this.prisma.subscriptionInvoice.updateMany({
        where: { id: invoice.id, status: "PENDING", checkoutUrl: null },
        data: { status: "FAILED", idempotencyKey: null },
      });
      this.telemetry.logger.warn(
        { invoiceId: invoice.id, err: error },
        "subscription.checkout.provider_failed",
      );
      if (error instanceof PaymentProviderUnavailable) {
        throw new ServiceUnavailableException(
          "Không kết nối được cổng thanh toán PayOS, vui lòng thử lại",
        );
      }
      throw error;
    }
  }

  async handlePayosWebhook(body: unknown) {
    const data = await this.provider.verifyWebhook(body);
    const orderCodeNum = Number(data.orderCode);
    if (!Number.isSafeInteger(orderCodeNum) || orderCodeNum <= 0) {
      throw new BadRequestException("Mã đơn hàng PayOS không hợp lệ");
    }

    const preInvoice = await this.prisma.subscriptionInvoice.findUnique({
      where: { providerOrderCode: BigInt(orderCodeNum) },
    });
    if (!preInvoice) {
      throw new NotFoundException(
        "Không tìm thấy hóa đơn thuê bao cho mã giao dịch này",
      );
    }

    const code = String(data.code ?? "");
    if (code !== "00") {
      await this.prisma.subscriptionInvoice.updateMany({
        where: { id: preInvoice.id, status: "PENDING" },
        data: { status: "FAILED" },
      });
      return { status: "FAILED", invoiceId: preInvoice.id };
    }

    if (Number(data.amount) < preInvoice.amount) {
      throw new BadRequestException(
        "Số tiền thanh toán không đủ cho hóa đơn gói SaaS",
      );
    }

    const now = this.clock.now();
    return this.transactions.run("subscription_webhook_apply", async (tx) => {
      await this.transactions.lock(tx, preInvoice.centerId);
      const invoice = await tx.subscriptionInvoice.findUnique({
        where: { id: preInvoice.id },
        include: { subscription: true, plan: true, center: true },
      });
      if (!invoice) {
        throw new NotFoundException("Không tìm thấy hóa đơn thuê bao");
      }
      if (invoice.status === "PAID") {
        return {
          status: "PAID",
          duplicate: true,
          invoiceId: invoice.id,
          subscriptionStatus: invoice.subscription.status,
          endsAt: invoice.subscription.endsAt.toISOString(),
        };
      }

      const activeBaseline = ["TRIAL", "ACTIVE"].includes(
        invoice.subscription.status,
      )
        ? invoice.subscription
        : null;
      const window = computeRenewalWindow(
        activeBaseline,
        now,
        invoice.plan.durationDays,
      );

      await tx.subscriptionInvoice.update({
        where: { id: invoice.id },
        data: { status: "PAID", paidAt: now },
      });

      const updatedSub = await tx.centerSubscription.update({
        where: { id: invoice.subscriptionId },
        data: {
          planId: invoice.planId,
          status: "ACTIVE",
          startsAt: window.startsAt,
          endsAt: window.endsAt,
          graceEndsAt: window.graceEndsAt,
          autoHiddenAt: null,
        },
      });

      let reactivated = false;
      if (invoice.subscription.autoHiddenAt !== null) {
        await tx.center.update({
          where: { id: invoice.centerId },
          data: { isActive: true },
        });
        await this.outbox.recordCenterAssigned(tx, {
          centerId: invoice.centerId,
          centerName: invoice.center.name,
          managerId: invoice.center.managerId,
          isActive: true,
        });
        reactivated = true;
      }

      await tx.bookingAuditLog.create({
        data: {
          centerId: invoice.centerId,
          action: "SUBSCRIPTION_RENEWED",
          actorUserId: invoice.userId,
          actorRole: "center_manager",
          metadata: {
            invoiceId: invoice.id,
            planCode: invoice.plan.code,
            amount: invoice.amount,
            endsAt: updatedSub.endsAt.toISOString(),
            reactivated,
          },
        },
      });

      this.telemetry.event("subscription_renewed", {
        centerId: invoice.centerId,
        invoiceId: invoice.id,
        reactivated,
      });

      return {
        status: "PAID",
        duplicate: false,
        invoiceId: invoice.id,
        subscriptionStatus: updatedSub.status,
        endsAt: updatedSub.endsAt.toISOString(),
        reactivated,
      };
    });
  }
}
