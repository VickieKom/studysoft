import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { LEVELS } from "../../../domain/student";
import { offerByToken } from "../../crm/offers";
import { publicProcedure, router } from "../core/trpc";

const publicOffer = z
  .object({
    firstName: z.string(),
    contact: z.string().nullable(),
    noticed: z.string().nullable(),
    level: z.enum(LEVELS).nullable(),
    plan: z.string().nullable(),
    price: z.number().int().nullable(),
    priceNote: z.string().nullable(),
    slots: z.array(z.string()),
  })
  .strict();

export const offersRouter = router({
  // Public: one of the few procedures reachable without a session
  // (architecture 8.1). The offer's page (#340) reads the offer by the token
  // of its link: the child's first name, the offer and the teacher's contact,
  // never the brief, the intro's notes or the parent's contact. An unknown,
  // closed and old token all answer NOT_FOUND. Read only: it opens no session.
  // A mutation although it changes nothing: tRPC sends a query's input in the
  // address, and the token must travel in the request body, never into an
  // access log (architecture 8.1), as `links.exchange` does.
  view: publicProcedure
    .input(z.object({ token: z.string().min(1).max(200) }))
    .output(publicOffer)
    .mutation(async ({ ctx, input }) => {
      // shortcut: no attempt limit per client address, add with the proxy setup (#54)
      const found = await offerByToken(ctx.db, input.token);
      if (!found) throw new TRPCError({ code: "NOT_FOUND" });
      return found;
    }),
});
