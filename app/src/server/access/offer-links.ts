// The parent's link to an offer (#340; architecture 8.1). Like the student's
// and the parent's links (links.ts), the token is derived, not stored:
// HMAC(LINK_KEY, request id ‖ "offer" ‖ generation); the database keeps only
// its hash, for the lookup. Unlike them it opens no session: the offer's page
// reads the offer by the token itself, read only, and nothing else is
// reachable through it. «Отказ» and «Стал учеником» close the link; the next
// copy after a «Отказ» taken back moves it to a new generation, so the old
// token stays dead.
import { createHash, createHmac } from "node:crypto";
import { env } from "../env";

export const offerTokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

export function deriveOfferToken(requestId: string, generation: number): string {
  return createHmac("sha256", env().LINK_KEY).update(`${requestId}|offer|${generation}`).digest("base64url");
}

/** The offer page's address: the token travels in the fragment, never to a server log. */
export function offerUrl(token: string): string {
  return new URL(`/o#${token}`, env().APP_URL).toString();
}
