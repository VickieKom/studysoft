// «Метрики» of finding students (#341): the calculation, shared by the
// server and its tests. Pure functions only.
import { DECLINE_REASONS, type DeclineReason, REQUEST_SOURCES, type RequestSource } from "./requests";

/** The steps of «Воронка», in order: a request reached a step when its furthest stage is that one or later. */
export const FUNNEL_STEPS = ["request", "intro_booked", "intro_held", "offer_sent", "became_student"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];
export const FUNNEL_STEP_LABELS: Record<FunnelStep, string> = {
  request: "Заявки",
  intro_booked: "Вводный записан",
  intro_held: "Вводный проведён",
  offer_sent: "Оффер отправлен",
  became_student: "Стал учеником",
};

/** One request of the period: its source, the furthest stage it reached, the reason if it is declined. */
export type CountedRequest = { source: RequestSource; furthestStage: FunnelStep; declineReason: DeclineReason | null };
/** One payment of the period: the source of the student's request, none for a student without one. */
export type CountedPayment = { source: RequestSource | null; amountMinor: number; currency: string };

/** A step's count and the conversion from the step before, in whole percent; none for the first step or after an empty one. */
export type StepCount = { step: FunnelStep; count: number; conversion: number | null };

export type FunnelMetrics = {
  funnel: StepCount[];
  bySource: { source: RequestSource; funnel: StepCount[] }[];
  declines: { reason: DeclineReason; count: number }[];
  /** By source in the order of the sources, «без источника» last; each currency apart. */
  payments: { source: RequestSource | null; currency: string; amountMinor: number }[];
};

const rank = (step: FunnelStep) => FUNNEL_STEPS.indexOf(step);

/** The requests that reached each step, and the conversion from the step before. */
export function funnelOf(requests: readonly CountedRequest[]): StepCount[] {
  return FUNNEL_STEPS.map((step, i) => {
    const count = requests.filter((r) => rank(r.furthestStage) >= i).length;
    const before = i === 0 ? 0 : requests.filter((r) => rank(r.furthestStage) >= i - 1).length;
    return { step, count, conversion: i === 0 || before === 0 ? null : Math.round((count / before) * 100) };
  });
}

export function funnelMetrics(requests: readonly CountedRequest[], payments: readonly CountedPayment[]): FunnelMetrics {
  const bySource = REQUEST_SOURCES.flatMap((source) => {
    const ofSource = requests.filter((r) => r.source === source);
    return ofSource.length === 0 ? [] : [{ source, funnel: funnelOf(ofSource) }];
  });
  const declines = DECLINE_REASONS.flatMap((reason) => {
    const count = requests.filter((r) => r.declineReason === reason).length;
    return count === 0 ? [] : [{ reason, count }];
  });
  const sums = new Map<string, { source: RequestSource | null; currency: string; amountMinor: number }>();
  for (const payment of payments) {
    const key = `${payment.source ?? ""}|${payment.currency}`;
    const sum = sums.get(key) ?? { source: payment.source, currency: payment.currency, amountMinor: 0 };
    sum.amountMinor += payment.amountMinor;
    sums.set(key, sum);
  }
  const order = (source: RequestSource | null) => (source === null ? REQUEST_SOURCES.length : REQUEST_SOURCES.indexOf(source));
  const paid = [...sums.values()].sort((a, b) => order(a.source) - order(b.source) || a.currency.localeCompare(b.currency));
  return { funnel: funnelOf(requests), bySource, declines, payments: paid };
}
