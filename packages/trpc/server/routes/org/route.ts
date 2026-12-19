import { TRPCError } from "@trpc/server";
import { and, eq } from "@repo/database";
import { members, organizations } from "@repo/database/schema";

import { orgProcedure, protectedProcedure, router } from "../../trpc";
import { z } from "../../schema";

export const orgRouter = router({
  list: protectedProcedure.query(({ ctx }) =>
    ctx.db
      .select({
        id: organizations.id,
        name: organizations.name,
        slug: organizations.slug,
        logo: organizations.logo,
      })
      .from(organizations)
      .innerJoin(
        members,
        and(
          eq(members.organizationId, organizations.id),
          eq(members.userId, ctx.session.user.id),
        ),
      ),
  ),

  current: protectedProcedure.query(async ({ ctx }) => {
    const organizationId = ctx.session.session.activeOrganizationId;

    if (!organizationId) {
      return null;
    }

    const [org] = await ctx.db
      .select()
      .from(organizations)
      .where(eq(organizations.id, organizationId));

    return org ?? null;
  }),

  getBySlug: protectedProcedure
    .input(z.object({ slug: z.string() }))
    .query(async ({ ctx, input }) => {
      const [org] = await ctx.db
        .select()
        .from(organizations)
        .innerJoin(
          members,
          and(
            eq(members.organizationId, organizations.id),
            eq(members.userId, ctx.session.user.id),
          ),
        )
        .where(eq(organizations.slug, input.slug));

      if (!org) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      return org.organization;
    }),

  // Update the active org's name/slug — owner only
  update: orgProcedure
    .input(
      z.object({
        name: z.string().min(1).optional(),
        slug: z.string().min(1).regex(/^[a-z0-9-]+$/).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.memberRole !== "owner") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the org owner can edit organization settings." });
      }

      const [updated] = await ctx.db
        .update(organizations)
        .set({
          ...(input.name ? { name: input.name } : {}),
          ...(input.slug ? { slug: input.slug } : {}),
        })
        .where(eq(organizations.id, ctx.org.id))
        .returning();

      return updated;
    }),
});
