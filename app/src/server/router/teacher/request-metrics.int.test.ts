import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, db } from "../../db/client";
import { clientRequest } from "../../db/schema";
import { seedTeachers, signedInHeaders } from "../../testing/requests";
import { createServerCaller } from "../index";

// «Метрики» of finding students (#341): the requests of a period by their
// date, counted at the furthest stage they reached; a deleted request counts
// anonymously; another teacher's never count; the payments of the period by
// the source of the student's request. Each test uses a month of its own in
// 2024, which nothing else touches. Names and amounts are synthetic.

const [teacherA, teacherB] = seedTeachers as [(typeof seedTeachers)[number], (typeof seedTeachers)[number]];
let teacher: ReturnType<typeof createServerCaller>;
let other: ReturnType<typeof createServerCaller>;

const newRequest = (caller: ReturnType<typeof createServerCaller>, firstName: string, source: "avito" | "profi", requestedOn: string) =>
  caller.teacher.requests.create({ firstName, age: null, schoolYear: "", contact: "", source, requestedOn }).then((r) => r.id);
const furthest = async (id: string) => (await db().select({ f: clientRequest.furthestStage }).from(clientRequest).where(eq(clientRequest.id, id)))[0]?.f;
const counts = (funnel: { count: number }[]) => funnel.map((s) => s.count);

beforeAll(async () => {
  teacher = createServerCaller(await signedInHeaders(teacherA));
  other = createServerCaller(await signedInHeaders(teacherB));
});

afterAll(closeDb);

describe("the furthest stage", () => {
  it("is kept when the request is declined or moved back, and rises with the stage", async () => {
    const id = await newRequest(teacher, "Дальняя", "avito", "2024-01-10");
    expect(await furthest(id)).toBe("request");
    await teacher.teacher.requests.move({ id, stage: "offer_sent" });
    expect(await furthest(id)).toBe("offer_sent");
    await teacher.teacher.requests.move({ id, stage: "declined", reason: "expensive", comment: "" });
    expect(await furthest(id)).toBe("offer_sent");
    await teacher.teacher.requests.move({ id, stage: "request" });
    expect(await furthest(id)).toBe("offer_sent");
    await teacher.teacher.requests.becomeStudent({ id });
    expect(await furthest(id)).toBe("became_student");
  });

  it("follows a booked intro", async () => {
    const id = await newRequest(teacher, "Вводная дальняя", "avito", "2024-01-11");
    await teacher.teacher.requests.bookIntro({ id, date: "2024-01-20", time: "10:00", durationMinutes: 60 });
    expect(await furthest(id)).toBe("intro_booked");
  });
});

describe("«Метрики»", () => {
  it("count the period's requests by the furthest stage, deleted ones too, never another teacher's", async () => {
    const declined = await newRequest(teacher, "Отказ после оффера", "avito", "2024-02-03");
    await teacher.teacher.requests.move({ id: declined, stage: "offer_sent" });
    await teacher.teacher.requests.move({ id: declined, stage: "declined", reason: "expensive", comment: "" });
    const deleted = await newRequest(teacher, "Удалённая", "profi", "2024-02-04");
    await teacher.teacher.requests.move({ id: deleted, stage: "intro_held" });
    await teacher.teacher.requests.remove({ id: deleted });
    await newRequest(teacher, "Просто заявка", "profi", "2024-02-28");
    await newRequest(teacher, "Мартовская", "avito", "2024-03-01");
    await newRequest(other, "Чужая", "avito", "2024-02-10");

    const metrics = await teacher.teacher.requests.metrics({ from: "2024-02-01", to: "2024-02-29" });
    expect(counts(metrics.funnel)).toEqual([3, 2, 2, 1, 0]);
    expect(metrics.bySource.map((s) => [s.source, counts(s.funnel)])).toEqual([
      ["profi", [2, 1, 1, 0, 0]],
      ["avito", [1, 1, 1, 1, 0]],
    ]);
    expect(metrics.declines).toEqual([{ reason: "expensive", count: 1 }]);

    const theirs = await other.teacher.requests.metrics({ from: "2024-02-01", to: "2024-02-29" });
    expect(counts(theirs.funnel)).toEqual([1, 0, 0, 0, 0]);
  });

  it("sum the payments of the period by the source of the student's request, the others «без источника»", async () => {
    const id = await newRequest(teacher, "Платящая", "avito", "2024-04-02");
    const { studentId } = await teacher.teacher.requests.becomeStudent({ id });
    await teacher.teacher.payments.addPayment({ studentId, paidOn: "2024-04-15", amount: "4000", comment: "" });
    await teacher.teacher.payments.addPayment({ studentId, paidOn: "2024-05-01", amount: "1000", comment: "" });
    const plain = await teacher.teacher.students.create({ firstName: "Без заявки", lastName: "", level: "A1", timeZone: "Europe/Moscow" });
    await teacher.teacher.payments.addPayment({ studentId: plain.id, paidOn: "2024-04-20", amount: "1500", comment: "" });

    const { payments } = await teacher.teacher.requests.metrics({ from: "2024-04-01", to: "2024-04-30" });
    expect(payments).toEqual([
      { source: "avito", currency: "RUB", amountMinor: 400_000 },
      { source: null, currency: "RUB", amountMinor: 150_000 },
    ]);
    expect((await other.teacher.requests.metrics({ from: "2024-04-01", to: "2024-04-30" })).payments).toEqual([]);
  });

  it("refuse a period that ends before it starts", async () => {
    await expect(teacher.teacher.requests.metrics({ from: "2024-02-10", to: "2024-02-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
