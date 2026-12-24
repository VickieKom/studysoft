// The furthest stage a request has reached (#341), kept beside its stage for
// the conversion in «Метрики»: «Отказ» and moving back never lower it.
import { type SQL, sql } from "drizzle-orm";
import { clientRequest } from "../db/schema";

/** The stages a request can reach, in their order (#341): «Отказ» is not one of them. */
const REACH_ORDER = sql.raw("ARRAY['request', 'intro_booked', 'intro_held', 'offer_sent', 'became_student']");

/**
 * The request's furthest stage after it moves to `stage` (#341): the further
 * of the two, so moving back or to «Отказ» never lowers it. `stage` is a SQL
 * value or expression.
 */
export const reach = (stage: SQL) =>
  sql`CASE WHEN array_position(${REACH_ORDER}, ${stage}) > array_position(${REACH_ORDER}, ${clientRequest.furthestStage}) THEN ${stage} ELSE ${clientRequest.furthestStage} END`;
