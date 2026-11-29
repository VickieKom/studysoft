import { publishedLanding } from "../../landing/landing";
import { publicProcedure, router } from "../core/trpc";
import { landingContent } from "../landing-schema";

export const landingPublicRouter = router({
  // Public: one of the few procedures reachable without a session
  // (architecture 8.1). It gives the published landing `/` shows (#435), or
  // null; never the draft, and nothing of any other teacher.
  published: publicProcedure.output(landingContent.nullable()).query(({ ctx }) => publishedLanding(ctx.db)),
});
