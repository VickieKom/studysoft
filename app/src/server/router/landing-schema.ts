// The landing's content as procedures take and give it (#435): the input and
// output schema of the teacher's and the public landing procedures.
import { z } from "zod";
import { LANDING_LIMITS } from "../../domain/landing";

const line = z.string().max(LANDING_LIMITS.line);
const text = z.string().max(LANDING_LIMITS.text);
const item = z.object({ title: line, text }).strict();
// A photo: its address (kept), a data URL (new) or null; checked by the landing module.
const photo = z.string().max(8_000_000).nullable();

export const landingContent = z
  .object({
    header: z.object({ name: line, tagline: line }).strict(),
    first: z.object({ title: line, subtitle: text, slogan: line, trust: text, photo }).strict(),
    method: z.object({ cards: z.array(item).max(LANDING_LIMITS.cards) }).strict(),
    about: z.object({ title: line, text, facts: text, photo }).strict(),
    start: z.object({ steps: z.array(item).max(LANDING_LIMITS.steps) }).strict(),
    price: z.object({ amount: line, unit: line, recommendation: text, goals: text, included: text, fixed: text, hours: text }).strict(),
    final: z.object({ title: line, text }).strict(),
    footer: z.object({ telegram: line, instagram: line, email: line }).strict(),
    policy: z.string().max(LANDING_LIMITS.policy),
  })
  .strict();
