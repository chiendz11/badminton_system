import type { Prisma, PrismaClient } from "../generated/client";

export const emailVerificationEligibility = {
  isVerified: true,
} satisfies Prisma.UserWhereInput;

type LockedSession = {
  id: string;
  userId: string;
  expiresAt: Date;
  revokedAt: Date | null;
};

export function createSessionStore(prisma: PrismaClient) {
  return {
    createSession: async (
      userId: string,
      tokenHash: string,
      expiresAt: Date,
    ) => {
      return prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
        const user = await tx.user.findFirst({
          where: {
            id: userId,
            isActive: true,
            ...emailVerificationEligibility,
          },
          include: {
            profile: true,
            staffAssignment: { select: { centerId: true, active: true } },
          },
        });
        if (!user) throw Error("Account is unavailable");
        await tx.session.create({
          data: {
            userId,
            expiresAt,
            refreshTokens: { create: { tokenHash, expiresAt } },
          },
          select: { id: true },
        });
        return user;
      });
    },

    revokeSession: async (tokenHash: string) => {
      // Update the same session row locked by refresh, including when the cookie was just rotated.
      await prisma.session.updateMany({
        where: { revokedAt: null, refreshTokens: { some: { tokenHash } } },
        data: { revokedAt: new Date() },
      });
    },

    rotateSession: (tokenHash: string, replacementHash: string) =>
      prisma.$transaction(
        async (tx) => {
          const token = await tx.refreshToken.findUnique({
            where: { tokenHash },
            select: { sessionId: true },
          });
          if (!token) return null;

          const [session] = await tx.$queryRaw<LockedSession[]>`
          SELECT id, "userId", "expiresAt", "revokedAt"
          FROM "Session"
          WHERE id = ${token.sessionId}::uuid
          FOR UPDATE
        `;
          const now = new Date();
          if (!session || session.revokedAt || session.expiresAt <= now)
            return null;

          // Re-read after the lock so a concurrent refresh cannot consume the same token twice.
          const current = await tx.refreshToken.findUnique({
            where: { tokenHash },
            select: { expiresAt: true, consumedAt: true },
          });
          if (!current || current.expiresAt <= now) return null;
          if (current.consumedAt) {
            await tx.session.update({
              where: { id: session.id },
              data: { revokedAt: now },
            });
            return null;
          }

          const user = await tx.user.findFirst({
            where: {
              id: session.userId,
              isActive: true,
              ...emailVerificationEligibility,
            },
            select: {
              id: true,
              email: true,
              role: true,
              authVersion: true,
              mustChangePassword: true,
              profile: { select: { name: true } },
              staffAssignment: { select: { centerId: true, active: true } },
            },
          });
          if (!user) return null;

          await tx.refreshToken.update({
            where: { tokenHash },
            data: { consumedAt: now },
          });
          await tx.refreshToken.create({
            data: {
              tokenHash: replacementHash,
              sessionId: session.id,
              expiresAt: session.expiresAt,
            },
          });
          return { user, expiresAt: session.expiresAt };
        },
        { isolationLevel: "ReadCommitted" },
      ),

    changePassword: (userId: string, passwordHash: string) =>
      prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
        const current = await tx.user.findFirst({
          where: {
            id: userId,
            isActive: true,
            ...emailVerificationEligibility,
          },
          select: { id: true },
        });
        if (!current) return null;
        const now = new Date();
        const user = await tx.user.update({
          where: { id: userId },
          data: {
            passwordHash,
            mustChangePassword: false,
            version: { increment: 1 },
            authVersion: { increment: 1 },
          },
          select: {
            id: true,
            email: true,
            role: true,
            authVersion: true,
            mustChangePassword: true,
            profile: { select: { name: true } },
            staffAssignment: { select: { centerId: true, active: true } },
          },
        });
        await tx.session.updateMany({
          where: { userId, revokedAt: null, expiresAt: { gt: now } },
          data: { revokedAt: now },
        });
        return user;
      }),

    createPasswordResetToken: async (
      userId: string,
      tokenHash: string,
      expiresAt: Date,
    ) => {
      await prisma.$transaction(async (tx) => {
        const now = new Date();
        await tx.passwordResetToken.updateMany({
          where: { userId, consumedAt: null },
          data: { consumedAt: now },
        });
        await tx.passwordResetToken.create({
          data: { tokenHash, userId, expiresAt },
        });
      });
    },

    consumePasswordResetToken: (tokenHash: string, passwordHash: string) =>
      prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<
          { tokenHash: string; userId: string }[]
        >`SELECT "tokenHash", "userId" FROM "PasswordResetToken" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
        if (!rows.length) return null;
        const token = await tx.passwordResetToken.findUnique({
          where: { tokenHash },
          select: { userId: true, expiresAt: true, consumedAt: true },
        });
        const now = new Date();
        if (!token || token.consumedAt || token.expiresAt <= now) return null;

        const user = await tx.user.findFirst({
          where: {
            id: token.userId,
            isActive: true,
            ...emailVerificationEligibility,
          },
          select: { id: true },
        });
        if (!user) return null;

        await tx.passwordResetToken.update({
          where: { tokenHash },
          data: { consumedAt: now },
        });
        await tx.user.update({
          where: { id: user.id },
          data: {
            passwordHash,
            mustChangePassword: false,
            version: { increment: 1 },
            authVersion: { increment: 1 },
          },
        });
        await tx.session.updateMany({
          where: { userId: user.id, revokedAt: null, expiresAt: { gt: now } },
          data: { revokedAt: now },
        });
        return { userId: user.id };
      }),
  };
}
