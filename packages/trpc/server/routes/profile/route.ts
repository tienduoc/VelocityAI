import { randomInt, randomUUID } from "node:crypto";

import { and, count, eq, inArray, ne } from "@repo/database";
import {
  featureRequests,
  members,
  organizations,
  projects,
  tasks,
  usersTable,
  verificationsTable,
} from "@repo/database/schema";
import { TRPCError } from "@trpc/server";

import type { ContextValue } from "../../context";
import { protectedProcedure, router } from "../../trpc";
import { z } from "../../schema";
import { enforceRateLimit } from "../../rate-limit";

const VERIFY_CODE_TTL_MINUTES = 10;

function verificationIdentifier(userId: string) {
  return `email-verify:${userId}`;
}

type DeletionPlan = {
  soloOrgIds: string[];
  reassignTargets: Map<string, string>;
};

const ROLE_PRIORITY: Record<string, number> = {
  owner: 0,
  admin: 1,
  manager: 2,
  developer: 3,
};

type MembershipRow = {
  orgId: string;
  orgName: string;
  role: string;
};

type MemberRow = {
  organizationId: string;
  userId: string;
  role: string;
};

function groupMembersByOrg(memberList: MemberRow[]): Map<string, MemberRow[]> {
  const map = new Map<string, MemberRow[]>();
  for (const m of memberList) {
    const list = map.get(m.organizationId) ?? [];
    list.push(m);
    map.set(m.organizationId, list);
  }
  return map;
}

function processMembership(
  m: MembershipRow,
  others: MemberRow[],
  soloOrgIds: string[],
  reassignTargets: Map<string, string>,
  blockedOrgs: string[],
) {
  if (others.length === 0) {
    soloOrgIds.push(m.orgId);
    return;
  }
  if (m.role === "owner" && !others.some((o) => o.role === "owner")) {
    blockedOrgs.push(m.orgName);
    return;
  }
  others.sort((a, b) => (ROLE_PRIORITY[a.role] ?? 9) - (ROLE_PRIORITY[b.role] ?? 9));
  reassignTargets.set(m.orgId, others[0]!.userId);
}

async function sweepAuthoredOrgs(
  ctx: ContextValue,
  userId: string,
  soloOrgIds: string[],
  reassignTargets: Map<string, string>,
) {
  const [authoredProjects, authoredFeatures] = await Promise.all([
    ctx.db
      .select({ orgId: projects.organizationId })
      .from(projects)
      .where(eq(projects.createdBy, userId)),
    ctx.db
      .select({ orgId: featureRequests.organizationId })
      .from(featureRequests)
      .where(eq(featureRequests.createdBy, userId)),
  ]);

  const authoredOrgIds = new Set<string>();
  for (const row of authoredProjects) authoredOrgIds.add(row.orgId);
  for (const row of authoredFeatures) authoredOrgIds.add(row.orgId);

  const candidateOrgIds = Array.from(authoredOrgIds).filter(
    (orgId) => !soloOrgIds.includes(orgId) && !reassignTargets.has(orgId),
  );
  if (candidateOrgIds.length === 0) return;

  const anyMembers = await ctx.db
    .select({ organizationId: members.organizationId, userId: members.userId })
    .from(members)
    .where(and(inArray(members.organizationId, candidateOrgIds), ne(members.userId, userId)));

  const memberByOrg = new Map<string, string>();
  for (const row of anyMembers) {
    if (!memberByOrg.has(row.organizationId)) {
      memberByOrg.set(row.organizationId, row.userId);
    }
  }

  for (const orgId of candidateOrgIds) {
    const targetUserId = memberByOrg.get(orgId);
    if (targetUserId) {
      reassignTargets.set(orgId, targetUserId);
    } else {
      soloOrgIds.push(orgId);
    }
  }
}

async function resolveAccountDeletionPlan(
  ctx: ContextValue,
  userId: string,
): Promise<DeletionPlan> {
  const myMemberships = await ctx.db
    .select({
      orgId: members.organizationId,
      orgName: organizations.name,
      role: members.role,
    })
    .from(members)
    .innerJoin(organizations, eq(organizations.id, members.organizationId))
    .where(eq(members.userId, userId));

  const soloOrgIds: string[] = [];
  const reassignTargets = new Map<string, string>();
  const blockedOrgs: string[] = [];

  const myOrgIds = myMemberships.map((m) => m.orgId);
  const otherMembers: MemberRow[] = myOrgIds.length > 0
    ? await ctx.db
        .select({
          organizationId: members.organizationId,
          userId: members.userId,
          role: members.role,
        })
        .from(members)
        .where(and(inArray(members.organizationId, myOrgIds), ne(members.userId, userId)))
    : [];

  const othersByOrg = groupMembersByOrg(otherMembers);
  for (const m of myMemberships) {
    const others = othersByOrg.get(m.orgId) ?? [];
    processMembership(m, others, soloOrgIds, reassignTargets, blockedOrgs);
  }

  if (blockedOrgs.length > 0) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `You are the only owner of ${blockedOrgs.join(
        ", ",
      )}. Transfer ownership to another member (or remove the other members so the organization is deleted with your account) and try again.`,
    });
  }

  await sweepAuthoredOrgs(ctx, userId, soloOrgIds, reassignTargets);

  return { soloOrgIds, reassignTargets };
}

async function executeAccountDeletion(
  ctx: ContextValue,
  userId: string,
  plan: DeletionPlan,
) {
  const { soloOrgIds, reassignTargets } = plan;
  await ctx.db.transaction(async (tx) => {
    if (soloOrgIds.length > 0) {
      await tx.delete(organizations).where(inArray(organizations.id, soloOrgIds));
    }
    const reassignUpdates = Array.from(reassignTargets.entries()).flatMap(([orgId, targetId]) => [
      tx
        .update(projects)
        .set({ createdBy: targetId })
        .where(and(eq(projects.organizationId, orgId), eq(projects.createdBy, userId))),
      tx
        .update(featureRequests)
        .set({ createdBy: targetId })
        .where(and(eq(featureRequests.organizationId, orgId), eq(featureRequests.createdBy, userId))),
    ]);
    if (reassignUpdates.length > 0) {
      await Promise.all(reassignUpdates);
    }
    // The user row cascades to sessions, accounts, memberships, device
    // codes, GitHub installations, comments, and AI conversations.
    await tx.delete(usersTable).where(eq(usersTable.id, userId));
    await tx
      .delete(verificationsTable)
      .where(eq(verificationsTable.identifier, verificationIdentifier(userId)));
  });
}

export const profileRouter = router({
  // Current user's email + verification state, read fresh from the DB so the
  // UI updates immediately after a successful verification.
  emailStatus: protectedProcedure.query(async ({ ctx }) => {
    const [user] = await ctx.db
      .select({ email: usersTable.email, emailVerified: usersTable.emailVerified })
      .from(usersTable)
      .where(eq(usersTable.id, ctx.session.user.id));

    if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "User not found" });
    return user;
  }),

  // Email a 6-digit code the user can enter to prove they own their address.
  // GitHub sign-ins often land with an unverified (or noreply) email, and we
  // refuse to send PRDs to unverified addresses — this is the way out.
  sendEmailVerificationCode: protectedProcedure.mutation(async ({ ctx }) => {
    enforceRateLimit({
      key: `email-verify-send:${ctx.session.user.id}`,
      limit: 5,
      windowMs: 10 * 60_000,
      message: "Too many verification emails — please wait a few minutes and try again.",
    });

    const [user] = await ctx.db
      .select({ name: usersTable.name, email: usersTable.email, emailVerified: usersTable.emailVerified })
      .from(usersTable)
      .where(eq(usersTable.id, ctx.session.user.id));

    if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "User not found" });
    if (user.emailVerified) return { alreadyVerified: true, email: user.email };
    if (!user.email.includes("@") || user.email.endsWith("@users.noreply.github.com")) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Your account has no reachable email address. Make your email public on GitHub or sign in with another method, then try again.",
      });
    }

    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const identifier = verificationIdentifier(ctx.session.user.id);

    // One live code per user — a resend invalidates the previous code.
    await ctx.db.delete(verificationsTable).where(eq(verificationsTable.identifier, identifier));
    await ctx.db.insert(verificationsTable).values({
      id: randomUUID(),
      identifier,
      value: JSON.stringify({ code, email: user.email }),
      expiresAt: new Date(Date.now() + VERIFY_CODE_TTL_MINUTES * 60_000),
    });

    await ctx.sendVerificationCode({
      to: user.email,
      name: user.name,
      code,
      expiresInMinutes: VERIFY_CODE_TTL_MINUTES,
    });

    return { alreadyVerified: false, email: user.email };
  }),

  // Check the 6-digit code and mark the account's email as verified.
  verifyEmailCode: protectedProcedure
    .input(z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") }))
    .mutation(async ({ ctx, input }) => {
      enforceRateLimit({
        key: `email-verify-check:${ctx.session.user.id}`,
        limit: 10,
        windowMs: 10 * 60_000,
        message: "Too many attempts — please wait a few minutes and try again.",
      });

      const identifier = verificationIdentifier(ctx.session.user.id);
      const [record] = await ctx.db
        .select()
        .from(verificationsTable)
        .where(eq(verificationsTable.identifier, identifier));

      if (!record || record.expiresAt.getTime() < Date.now()) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "This code has expired. Request a new one and try again.",
        });
      }

      let stored: { code?: string; email?: string } = {};
      try {
        stored = JSON.parse(record.value) as { code?: string; email?: string };
      } catch {
        // Corrupt record — treat as expired below.
      }

      const [user] = await ctx.db
        .select({ email: usersTable.email })
        .from(usersTable)
        .where(eq(usersTable.id, ctx.session.user.id));

      if (!stored.code || !stored.email || stored.email !== user?.email) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "This code is no longer valid. Request a new one and try again.",
        });
      }

      if (stored.code !== input.code) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "That code doesn't match. Double-check the email and try again.",
        });
      }

      await ctx.db
        .update(usersTable)
        .set({ emailVerified: true, updatedAt: new Date() })
        .where(eq(usersTable.id, ctx.session.user.id));
      await ctx.db.delete(verificationsTable).where(eq(verificationsTable.identifier, identifier));

      return { verified: true };
    }),

  // All organizations the current user belongs to, with their role
  memberships: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db
      .select({
        orgId: organizations.id,
        orgName: organizations.name,
        role: members.role,
      })
      .from(members)
      .innerJoin(organizations, eq(organizations.id, members.organizationId))
      .where(eq(members.userId, ctx.session.user.id));

    // Attach member count for each org
    const withCounts = await Promise.all(
      rows.map(async (row) => {
        const countResult = await ctx.db
          .select({ memberCount: count() })
          .from(members)
          .where(eq(members.organizationId, row.orgId));
        const memberCount = countResult[0]?.memberCount ?? 0;
        return { ...row, memberCount };
      }),
    );

    return withCounts;
  }),

  // All tasks assigned to the current user across all orgs
  myTasks: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db
      .select({
        id: tasks.id,
        title: tasks.title,
        status: tasks.status,
        type: tasks.type,
        featureTitle: featureRequests.title,
        orgName: organizations.name,
        featureId: tasks.featureId,
        organizationId: featureRequests.organizationId,
      })
      .from(tasks)
      .innerJoin(featureRequests, eq(featureRequests.id, tasks.featureId))
      .innerJoin(organizations, eq(organizations.id, featureRequests.organizationId))
      .where(eq(tasks.assignedTo, ctx.session.user.id))
      .limit(20);

    return rows;
  }),

  // Permanently delete the current user's account. Organizations where the
  // user is the only member are deleted outright (cascades wipe their
  // projects, features, PRDs, tasks, reviews, keys, …). In shared orgs the
  // content belongs to the org, so the user's authored projects/features are
  // reassigned to another member — their created_by FKs are ON DELETE
  // RESTRICT and would otherwise block the user delete. The only hard stop:
  // the user is the sole OWNER of an org that still has other members —
  // ownership must be transferred (or the org deleted) first.
  deleteAccount: protectedProcedure
    .input(z.object({ confirmation: z.string() }))
    .mutation(async ({ ctx, input }) => {
      enforceRateLimit({
        key: `delete-account:${ctx.session.user.id}`,
        limit: 5,
        windowMs: 10 * 60_000,
        message: "Too many attempts — please wait a few minutes and try again.",
      });

      const userId = ctx.session.user.id;
      const [user] = await ctx.db
        .select({ email: usersTable.email })
        .from(usersTable)
        .where(eq(usersTable.id, userId));
      if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "User not found" });

      if (input.confirmation.trim().toLowerCase() !== user.email.toLowerCase()) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Type your account email exactly to confirm deletion.",
        });
      }

      const plan = await resolveAccountDeletionPlan(ctx, userId);
      await executeAccountDeletion(ctx, userId, plan);

      return { deleted: true };
    }),
});
