// «Метрики» of finding students (#341): the requests of a period by their
// date — deleted ones too, as the anonymous count they left — and the
// payments made in it, each with the source of its student's request. The
// teacher's only. The calculation is `funnelMetrics` (domain/funnel-metrics.ts).
import { and, between, eq, sql } from "drizzle-orm";
import { type CountedPayment, type CountedRequest, type FunnelMetrics, funnelMetrics } from "../../domain/funnel-metrics";
import type { Database } from "../db/client";
import { clientRequest, payment, priceTerms } from "../db/schema";

export async function requestMetrics(database: Database, teacherId: string, period: { from: string; to: string }): Promise<FunnelMetrics> {
  const requests = await database
    .select({ source: clientRequest.source, furthestStage: clientRequest.furthestStage, declineReason: clientRequest.declineReason, stage: clientRequest.stage })
    .from(clientRequest)
    .where(and(eq(clientRequest.teacherId, teacherId), between(clientRequest.requestedOn, period.from, period.to)));

  // The currency of the student's terms on the payment's date, else of their first terms (#83).
  const currency = sql<string>`COALESCE(
    (SELECT t.currency FROM ${priceTerms} AS t WHERE t.student_id = ${payment.studentId} AND t.teacher_id = ${teacherId} AND t.valid_from <= ${payment.paidOn} ORDER BY t.valid_from DESC LIMIT 1),
    (SELECT t.currency FROM ${priceTerms} AS t WHERE t.student_id = ${payment.studentId} AND t.teacher_id = ${teacherId} ORDER BY t.valid_from ASC LIMIT 1),
    'RUB')`;
  const payments = await database
    .select({ source: clientRequest.source, amountMinor: payment.amountMinor, currency })
    .from(payment)
    .leftJoin(clientRequest, and(eq(clientRequest.studentId, payment.studentId), eq(clientRequest.teacherId, teacherId), eq(clientRequest.stage, "became_student")))
    .where(and(eq(payment.teacherId, teacherId), between(payment.paidOn, period.from, period.to)));

  return funnelMetrics(
    requests.map((r) => ({
      source: r.source,
      furthestStage: r.furthestStage,
      declineReason: r.stage === "declined" ? r.declineReason : null,
    })) as CountedRequest[],
    payments as CountedPayment[],
  );
}
