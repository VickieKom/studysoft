import { describe, expect, it } from "vitest";
import { type CountedRequest, funnelMetrics, funnelOf } from "./funnel-metrics";

// «Метрики» of finding students (#341): the funnel by the furthest stage, the
// same by source, the declines and the payments by source. Synthetic counts.

const req = (source: CountedRequest["source"], furthestStage: CountedRequest["furthestStage"], declineReason: CountedRequest["declineReason"] = null): CountedRequest => ({
  source,
  furthestStage,
  declineReason,
});

const requests = [
  req("avito", "became_student"),
  req("avito", "offer_sent", "expensive"),
  req("avito", "request"),
  req("profi", "intro_booked", "time"),
  req("profi", "request"),
];

describe("the funnel", () => {
  it("counts the requests that reached each step, a declined one included, and the conversion from the step before", () => {
    expect(funnelOf(requests)).toEqual([
      { step: "request", count: 5, conversion: null },
      { step: "intro_booked", count: 3, conversion: 60 },
      { step: "intro_held", count: 2, conversion: 67 },
      { step: "offer_sent", count: 2, conversion: 100 },
      { step: "became_student", count: 1, conversion: 50 },
    ]);
  });

  it("has no conversion after an empty step, and nothing for no requests", () => {
    expect(funnelOf([req("social", "request")]).map((s) => s.conversion)).toEqual([null, 0, null, null, null]);
    expect(funnelOf([]).every((s) => s.count === 0 && s.conversion === null)).toBe(true);
  });
});

describe("the metrics", () => {
  it("give the funnel of each source that has requests, in the order of the sources", () => {
    const { bySource } = funnelMetrics(requests, []);
    expect(bySource.map((s) => s.source)).toEqual(["profi", "avito"]);
    expect(bySource.find((s) => s.source === "profi")?.funnel.map((s) => s.count)).toEqual([2, 1, 0, 0, 0]);
    expect(bySource.find((s) => s.source === "avito")?.funnel.map((s) => s.count)).toEqual([3, 2, 2, 2, 1]);
  });

  it("count the reasons of the declines, leaving out the ones nobody gave", () => {
    expect(funnelMetrics(requests, []).declines).toEqual([
      { reason: "expensive", count: 1 },
      { reason: "time", count: 1 },
    ]);
  });

  it("sum the payments by source and by currency, «без источника» last", () => {
    const { payments } = funnelMetrics(
      [],
      [
        { source: null, amountMinor: 150_000, currency: "RUB" },
        { source: "avito", amountMinor: 300_000, currency: "RUB" },
        { source: "avito", amountMinor: 100_000, currency: "RUB" },
        { source: "avito", amountMinor: 5_000, currency: "USD" },
        { source: "profi", amountMinor: 200_000, currency: "RUB" },
      ],
    );
    expect(payments).toEqual([
      { source: "profi", currency: "RUB", amountMinor: 200_000 },
      { source: "avito", currency: "RUB", amountMinor: 400_000 },
      { source: "avito", currency: "USD", amountMinor: 5_000 },
      { source: null, currency: "RUB", amountMinor: 150_000 },
    ]);
  });
});
