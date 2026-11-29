import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { isLandingOwner, landingDraft, publishLanding, saveLandingDraft, unpublishLanding } from "../../landing/landing";
import { router, teacherProcedure } from "../core/trpc";
import { landingContent } from "../landing-schema";

// «Лендинг» (#435): only the teacher the deployment names has it; for every
// other teacher each procedure is NOT_FOUND, as for a record of another teacher.

const notFound = () => new TRPCError({ code: "NOT_FOUND" });
const ok = z.object({ ok: z.literal(true) }).strict();

const ownerProcedure = teacherProcedure.use(async ({ ctx, next }) => {
  if (!(await isLandingOwner(ctx.db, ctx.teacherId))) throw notFound();
  return next();
});

export const landingRouter = router({
  /** Whether the section is shown: true for the landing's owner only. */
  available: teacherProcedure.output(z.boolean()).query(({ ctx }) => isLandingOwner(ctx.db, ctx.teacherId)),

  /** The draft, and whether it is published and differs from what `/` shows. */
  draft: ownerProcedure
    .output(z.object({ content: landingContent, published: z.boolean(), unpublishedChanges: z.boolean() }).strict())
    .query(({ ctx }) => landingDraft(ctx.db, ctx.teacherId)),

  /** «Сохранить черновик». */
  save: ownerProcedure
    .input(landingContent)
    .output(ok)
    .mutation(async ({ ctx, input }) => {
      const result = await saveLandingDraft(ctx.db, ctx.teacherId, input);
      if (!result.ok) throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
      return { ok: true as const };
    }),

  /** «Опубликовать»: refused without the policy's text or the first screen's title. */
  publish: ownerProcedure.output(ok).mutation(async ({ ctx }) => {
    const result = await publishLanding(ctx.db, ctx.teacherId);
    if (!result.ok) throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
    return { ok: true as const };
  }),

  /** «Снять с публикации». */
  unpublish: ownerProcedure.output(ok).mutation(async ({ ctx }) => {
    await unpublishLanding(ctx.db, ctx.teacherId);
    return { ok: true as const };
  }),
});
