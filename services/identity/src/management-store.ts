import { randomUUID } from "node:crypto";
import type { Actor } from "@badminton/auth-contracts";
import { Prisma, type PrismaClient } from "../generated/client";
import type { EnsureExternalUser } from "./access";
import type { DirectoryUser, ManagementStore } from "./management";

const selectUser = {
  id: true,
  email: true,
  role: true,
  isActive: true,
  isVerified: true,
  mustChangePassword: true,
  version: true,
  authVersion: true,
  profile: { select: { name: true, phone: true, avatarFileId: true, avatarUrl: true } },
  staffAssignment: { select: { centerId: true, active: true } },
  centerAssignments: {
    where: { active: true },
    select: { centerId: true },
  },
} satisfies Prisma.UserSelect;
type SelectedUser = Prisma.UserGetPayload<{ select: typeof selectUser }>;
function publicUser(
  user: Partial<SelectedUser> & {
    id: string;
    email: string;
    role: DirectoryUser["role"];
    isActive: boolean;
    isVerified: boolean;
    version: number;
    authVersion: number;
  },
): DirectoryUser {
  return {
    userId: user.id,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    isVerified: user.isVerified,
    version: user.version,
    authVersion: user.authVersion,
    name: user.profile?.name ?? user.email,
    phone: user.profile?.phone ?? null,
    avatarFileId: user.profile?.avatarFileId ?? null,
    avatarUrl: user.profile?.avatarUrl ?? null,
    mustChangePassword: Boolean(user.mustChangePassword),
    staffCenterId: user.staffAssignment?.active
      ? user.staffAssignment.centerId
      : null,
    managedCenterIds: Array.isArray(user.centerAssignments)
      ? user.centerAssignments.map((item) => item.centerId)
      : [],
  };
}

export interface ManagementStoreOptions {
  keycloakManaged?: boolean;
}

export function createExternalUserEnsurer(
  prisma: PrismaClient,
): EnsureExternalUser {
  return async (actor: Actor) => {
    const email = (
      actor.email?.trim().toLowerCase() || `${actor.userId}@oidc.local`
    ).slice(0, 254);
    const displayName = (actor.name?.trim() || email).slice(0, 150);
    try {
      return await prisma.$transaction(async (tx) => {
        const existingById = await tx.user.findUnique({
          where: { id: actor.userId },
          include: {
            profile: true,
            staffAssignment: { select: { centerId: true, active: true } },
          },
        });
        if (existingById) return existingById;

        const existingByEmail = await tx.user.findUnique({
          where: { email },
          select: { id: true },
        });
        if (existingByEmail) return null;

        const now = new Date();
        const created = await tx.user.create({
          data: {
            id: actor.userId,
            email,
            passwordHash: null,
            role: actor.role,
            isActive: true,
            isVerified: true,
            mustChangePassword: false,
            authVersion: actor.authVersion ?? 0,
            profile: { create: { name: displayName } },
          },
          include: {
            profile: true,
            staffAssignment: { select: { centerId: true, active: true } },
          },
        });
        const id = randomUUID();
        await tx.identityOutbox.create({
          data: {
            id,
            userId: created.id,
            version: created.version,
            event: {
              id,
              type: "identity.user-updated.v1",
              aggregateId: created.id,
              createdAt: now.toISOString(),
              schemaVersion: 1,
              producer: "identity-service",
              correlationId: id,
              payload: {
                userId: created.id,
                isActive: created.isActive,
                role: created.role,
                version: created.version,
              },
            },
          },
        });
        return created;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return prisma.user.findUnique({
          where: { id: actor.userId },
          include: {
            profile: true,
            staffAssignment: { select: { centerId: true, active: true } },
          },
        });
      }
      throw error;
    }
  };
}

export function createManagementStore(
  prisma: PrismaClient,
  options: ManagementStoreOptions = {},
): ManagementStore {
  const keycloakManaged = Boolean(options.keycloakManaged);
  return {
    byId: (id) =>
      prisma.user.findUnique({
        where: { id },
        include: {
          profile: true,
          staffAssignment: { select: { centerId: true, active: true } },
        },
      }),
    byEmail: (email) =>
      prisma.user.findUnique({
        where: { email },
        include: {
          profile: true,
          staffAssignment: { select: { centerId: true, active: true } },
        },
      }),
    profile: async (id) => {
      const user = await prisma.user.findUnique({
        where: { id },
        select: selectUser,
      });
      return user ? publicUser(user) : null;
    },
    updateProfile: (id, patch) =>
      prisma.$transaction(async (tx) => {
        const user = await tx.user.findUniqueOrThrow({ where: { id } });
        await tx.profile.upsert({
          where: { userId: id },
          create: {
            userId: id,
            name: patch.name ?? user.email,
            phone: patch.phone,
            avatarFileId: patch.avatarFileId,
            avatarUrl: patch.avatarUrl,
          },
          update: patch,
        });
        return publicUser(
          await tx.user.update({
            where: { id },
            data: { version: { increment: 1 } },
            select: selectUser,
          }),
        );
      }),
    list: async ({ role, isActive, search, offset, limit }) => {
      const where: Prisma.UserWhereInput = {
        role,
        isActive,
        ...(search
          ? {
              OR: [
                { email: { contains: search, mode: "insensitive" } },
                {
                  profile: { name: { contains: search, mode: "insensitive" } },
                },
              ],
            }
          : {}),
      };
      const [users, total] = await prisma.$transaction(
        [
          prisma.user.findMany({
            where,
            select: selectUser,
            skip: offset,
            take: limit,
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          }),
          prisma.user.count({ where }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
      return { users: users.map(publicUser), total };
    },
    directory: async ({ role, isActive, afterId, limit }) => {
      const users = await prisma.user.findMany({
        where: { role, isActive, ...(afterId ? { id: { gt: afterId } } : {}) },
        select: {
          id: true,
          role: true,
          isActive: true,
          profile: { select: { name: true } },
        },
        orderBy: { id: "asc" },
        take: limit,
      });
      return users.map((user) => ({
        userId: user.id,
        displayName: user.profile?.name ?? null,
        role: user.role,
        isActive: user.isActive,
      }));
    },
    changeUser: (actorId, userId, patch, reason, correlationId) =>
      prisma.$transaction(async (tx) => {
        // Serialize account changes with session creation and manager assignment.
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
        if (!rows.length) return null;
        const before = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: selectUser,
        });
        const securityChanged =
          (patch.role !== undefined && patch.role !== before.role) ||
          (patch.isActive !== undefined && patch.isActive !== before.isActive);
        const user = await tx.user.update({
          where: { id: userId },
          data: {
            ...patch,
            version: { increment: 1 },
            ...(securityChanged && !keycloakManaged
              ? { authVersion: { increment: 1 } }
              : {}),
          },
          select: selectUser,
        });
        const now = new Date();
        if (securityChanged) {
          await tx.session.updateMany({
            where: { userId, revokedAt: null, expiresAt: { gt: now } },
            data: { revokedAt: now },
          });
        }
        if (
          patch.isActive === false ||
          (patch.role !== undefined && patch.role !== "center_manager")
        ) {
          await tx.centerAssignment.updateMany({
            where: { userId, active: true },
            data: { active: false },
          });
        }
        if (
          before.role === "staff" &&
          (patch.isActive === false ||
            (patch.role !== undefined && patch.role !== "staff"))
        ) {
          await tx.staffAssignment.updateMany({
            where: { userId, active: true },
            data: { active: false },
          });
        }
        await tx.identityAudit.create({
          data: {
            actorId,
            userId,
            action: patch.role === undefined ? "status" : "role",
            reason,
            before: { role: before.role, isActive: before.isActive },
            after: { role: user.role, isActive: user.isActive },
          },
        });
        const id = randomUUID();
        const event = {
          id,
          type: "identity.user-updated.v1",
          aggregateId: userId,
          createdAt: now.toISOString(),
          schemaVersion: 1,
          producer: "identity-service",
          correlationId: correlationId?.slice(0, 128) || id,
          payload: {
            userId,
            isActive: user.isActive,
            role: user.role,
            version: user.version,
          },
        };
        await tx.identityOutbox.create({
          data: { id, userId, version: user.version, event },
        });
        return publicUser(user);
      }),
    assign: (actorId, assignment) =>
      prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${assignment.userId}::uuid FOR UPDATE`;
        const user = await tx.user.findUnique({
          where: { id: assignment.userId },
        });
        if (
          !user?.isActive ||
          !user.isVerified ||
          user.role !== "center_manager"
        )
          return false;
        await tx.centerAssignment.upsert({
          where: { centerId: assignment.centerId },
          create: { ...assignment, assignedBy: actorId },
          update: { ...assignment, assignedBy: actorId },
        });
        return true;
      }),

    listStaff: async ({ centerIds, isActive, search, offset, limit }) => {
      if (centerIds && !centerIds.length) return { items: [], total: 0 };
      const where: Prisma.UserWhereInput = {
        role: "staff",
        ...(isActive === undefined ? {} : { isActive }),
        staffAssignment: centerIds
          ? { centerId: { in: centerIds } }
          : { isNot: null },
        ...(search
          ? {
              OR: [
                { email: { contains: search, mode: "insensitive" } },
                {
                  profile: { name: { contains: search, mode: "insensitive" } },
                },
                {
                  profile: { phone: { contains: search, mode: "insensitive" } },
                },
              ],
            }
          : {}),
      };
      const [users, total] = await prisma.$transaction(
        [
          prisma.user.findMany({
            where,
            select: selectUser,
            skip: offset,
            take: limit,
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          }),
          prisma.user.count({ where }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
      return { items: users.map(publicUser), total };
    },

    createStaff: async (actorId, input, correlationId) => {
      try {
        return await prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              ...(input.id ? { id: input.id } : {}),
              email: input.email,
              passwordHash: input.passwordHash,
              role: "staff",
              isActive: true,
              isVerified: true,
              mustChangePassword: input.mustChangePassword ?? true,
              profile: {
                create: {
                  name: input.name,
                  ...(input.phone !== undefined ? { phone: input.phone } : {}),
                },
              },
              staffAssignment: {
                create: {
                  centerId: input.centerId,
                  active: true,
                  assignedBy: actorId,
                },
              },
            },
            select: selectUser,
          });
          const id = randomUUID();
          const now = new Date();
          await tx.identityAudit.create({
            data: {
              id: randomUUID(),
              actorId,
              userId: user.id,
              action: "staff_create",
              reason: `Tạo tài khoản nhân viên cho cụm sân ${input.centerId}`,
              before: {},
              after: {
                role: "staff",
                isActive: true,
                centerId: input.centerId,
                mustChangePassword: true,
              },
            },
          });
          await tx.identityOutbox.create({
            data: {
              id,
              userId: user.id,
              version: user.version,
              event: {
                id,
                type: "identity.user-updated.v1",
                aggregateId: user.id,
                createdAt: now.toISOString(),
                schemaVersion: 1,
                producer: "identity-service",
                correlationId: correlationId?.slice(0, 128) || id,
                payload: {
                  userId: user.id,
                  isActive: user.isActive,
                  role: user.role,
                  version: user.version,
                },
              },
            },
          });
          return publicUser(user);
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          return null;
        }
        throw error;
      }
    },

    updateStaff: (actorId, userId, patch, reason, correlationId) =>
      prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
        if (!rows.length) return null;
        const before = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: selectUser,
        });
        if (before.role !== "staff") return null;

        const activeChanged =
          patch.isActive !== undefined && patch.isActive !== before.isActive;
        if (patch.name !== undefined || patch.phone !== undefined) {
          await tx.profile.upsert({
            where: { userId },
            create: {
              userId,
              name: patch.name ?? before.email,
              phone: patch.phone ?? null,
            },
            update: {
              ...(patch.name !== undefined ? { name: patch.name } : {}),
              ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
            },
          });
        }
        if (patch.isActive !== undefined) {
          await tx.staffAssignment.updateMany({
            where: { userId },
            data: { active: patch.isActive },
          });
        }
        const now = new Date();
        if (activeChanged && patch.isActive === false) {
          await tx.session.updateMany({
            where: { userId, revokedAt: null, expiresAt: { gt: now } },
            data: { revokedAt: now },
          });
        }
        const updated = await tx.user.update({
          where: { id: userId },
          data: {
            ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
            version: { increment: 1 },
            ...(activeChanged && !keycloakManaged
              ? { authVersion: { increment: 1 } }
              : {}),
          },
          select: selectUser,
        });
        await tx.identityAudit.create({
          data: {
            id: randomUUID(),
            actorId,
            userId,
            action: activeChanged ? "status" : "staff_update",
            reason,
            before: {
              name: before.profile?.name ?? before.email,
              phone: before.profile?.phone ?? null,
              isActive: before.isActive,
            },
            after: {
              name: updated.profile?.name ?? updated.email,
              phone: updated.profile?.phone ?? null,
              isActive: updated.isActive,
            },
          },
        });
        const id = randomUUID();
        await tx.identityOutbox.create({
          data: {
            id,
            userId,
            version: updated.version,
            event: {
              id,
              type: "identity.user-updated.v1",
              aggregateId: userId,
              createdAt: now.toISOString(),
              schemaVersion: 1,
              producer: "identity-service",
              correlationId: correlationId?.slice(0, 128) || id,
              payload: {
                userId,
                isActive: updated.isActive,
                role: updated.role,
                version: updated.version,
              },
            },
          },
        });
        return publicUser(updated);
      }),

    provisionPartnerManager: (actorId, input, correlationId) =>
      prisma.$transaction(async (tx) => {
        const now = new Date();
        const existing = await tx.user.findUnique({
          where: { email: input.email },
          select: selectUser,
        });

        if (existing) {
          if (existing.role !== "center_manager" || !existing.isActive) {
            return "CONFLICT" as const;
          }
          await tx.centerAssignment.upsert({
            where: { centerId: input.centerId },
            create: {
              centerId: input.centerId,
              userId: existing.id,
              active: true,
              assignedBy: actorId,
            },
            update: {
              userId: existing.id,
              active: true,
              assignedBy: actorId,
            },
          });
          const updated = await tx.user.update({
            where: { id: existing.id },
            data: { version: { increment: 1 } },
            select: selectUser,
          });
          await tx.identityAudit.create({
            data: {
              id: randomUUID(),
              actorId,
              userId: existing.id,
              action: "partner_branch",
              reason: `Gắn chi nhánh ${input.centerId} cho đối tác`,
              before: {
                managedCenterIds: existing.centerAssignments.map(
                  (a) => a.centerId,
                ),
              },
              after: {
                managedCenterIds: updated.centerAssignments.map(
                  (a) => a.centerId,
                ),
              },
            },
          });
          const id = randomUUID();
          await tx.identityOutbox.create({
            data: {
              id,
              userId: updated.id,
              version: updated.version,
              event: {
                id,
                type: "identity.user-updated.v1",
                aggregateId: updated.id,
                createdAt: now.toISOString(),
                schemaVersion: 1,
                producer: "identity-service",
                correlationId: correlationId?.slice(0, 128) || id,
                payload: {
                  userId: updated.id,
                  isActive: updated.isActive,
                  role: updated.role,
                  version: updated.version,
                },
              },
            },
          });
          return { user: publicUser(updated), created: false };
        }

        const created = await tx.user.create({
          data: {
            ...(input.id ? { id: input.id } : {}),
            email: input.email,
            passwordHash: input.passwordHash,
            role: "center_manager",
            isActive: true,
            isVerified: true,
            mustChangePassword: input.mustChangePassword ?? true,
            profile: {
              create: {
                name: input.name,
                ...(input.phone !== undefined ? { phone: input.phone } : {}),
              },
            },
            centerAssignments: {
              create: {
                centerId: input.centerId,
                active: true,
                assignedBy: actorId,
              },
            },
          },
          select: selectUser,
        });
        await tx.identityAudit.create({
          data: {
            id: randomUUID(),
            actorId,
            userId: created.id,
            action: "partner_provision",
            reason: `Cấp tài khoản center_manager cho cụm sân ${input.centerId}`,
            before: {},
            after: {
              role: "center_manager",
              isActive: true,
              centerId: input.centerId,
              mustChangePassword: true,
            },
          },
        });
        const id = randomUUID();
        await tx.identityOutbox.create({
          data: {
            id,
            userId: created.id,
            version: created.version,
            event: {
              id,
              type: "identity.user-updated.v1",
              aggregateId: created.id,
              createdAt: now.toISOString(),
              schemaVersion: 1,
              producer: "identity-service",
              correlationId: correlationId?.slice(0, 128) || id,
              payload: {
                userId: created.id,
                isActive: created.isActive,
                role: created.role,
                version: created.version,
              },
            },
          },
        });
        return { user: publicUser(created), created: true };
      }),
  };
}
