import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, db } from "../../db/client";
import { clientRequest, clientRequestOffer, introBriefTemplate } from "../../db/schema";
import { seedTeachers, signedInHeaders } from "../../testing/requests";
import { createServerCaller, handleRouterRequest, ROUTER_ENDPOINT } from "../index";

// The offer for the parent and «Стал учеником» (#340): the offer's page reads
// the offer by its link's token and nothing else; «Отказ» and «Стал учеником»
// close the link and the next copy reissues it; the card is filled in from the
// request and its brief; another teacher gets NOT_FOUND; «Стал учеником» and
// a send wait for a «Отказ» holding the request. Names and answers are synthetic.

const [teacherA, teacherB] = seedTeachers as [(typeof seedTeachers)[number], (typeof seedTeachers)[number]];
let teacher: ReturnType<typeof createServerCaller>;
let other: ReturnType<typeof createServerCaller>;
const anyone = () => createServerCaller(new Headers());

const today = new Date().toISOString().slice(0, 10);
const tokenOf = (url: string) => url.split("#")[1]!;
const newRequest = async (firstName: string, contact = "+7 900 000-00-50") =>
  (await teacher.teacher.requests.create({ firstName, age: 9, schoolYear: "3", contact, source: "avito", requestedOn: today })).id;
const offerContent = { noticed: "Понимает на слух", level: "A1" as const, plan: "Два раза в неделю", price: 1000, priceNote: "Цена закреплена", slots: ["вторник 17:00"] };

/** A brief with private notes and an intro outcome with private notes. */
async function withBrief(id: string) {
  const { questions } = await teacher.teacher.requests.brief({ id });
  await teacher.teacher.requests.saveBrief({
    id,
    questions,
    answers: {
      goals: { choices: [], note: "Цель-секрет" },
      measure: { choices: [], note: "Метрика-секрет" },
      pains: { choices: [], note: "Боль-секрет" },
      school: { choices: [], note: "Школа-секрет" },
      interests: { choices: [], note: "Динозавры" },
    },
    convenientTime: { timeZone: "Asia/Novosibirsk", days: ["Вт"], ranges: [{ from: "16:00", to: "19:00" }] },
  });
  await teacher.teacher.requests.saveIntroOutcome({ id, level: "A1", notes: "Заметка-секрет" });
}

/** Holds the request row FOR UPDATE in a transaction of its own, as a «Отказ» saving at that moment would, until released. */
function holdRequest(id: string) {
  let release!: () => void;
  let taken!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const lockTaken = new Promise<void>((resolve) => (taken = resolve));
  const done = db().transaction(async (tx) => {
    await tx.select({ id: clientRequest.id }).from(clientRequest).where(eq(clientRequest.id, id)).for("update");
    taken();
    await held;
    await tx.update(clientRequest).set({ stage: "declined", declineReason: "expensive" }).where(eq(clientRequest.id, id));
  });
  return { lockTaken, release, done };
}

/** Whether a promise is still pending after a moment. */
async function stillWaiting(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
  return !settled;
}

beforeAll(async () => {
  teacher = createServerCaller(await signedInHeaders(teacherA));
  other = createServerCaller(await signedInHeaders(teacherB));
  const teacherId = (await teacher.teacher.session.me()).id;
  // The starting set, whatever another file left.
  await db().delete(introBriefTemplate).where(eq(introBriefTemplate.teacherId, teacherId));
  await teacher.teacher.requests.saveOfferSettings({ price: 1000, priceNote: "Цена закреплена", parentContact: "https://t.me/demo_teacher" });
});

afterAll(closeDb);

describe("the offer", () => {
  it("starts from the intro's level and the price of «Настройки», and is refused to another teacher", async () => {
    const id = await newRequest("Черновая");
    await teacher.teacher.requests.saveIntroOutcome({ id, level: "A2", notes: "" });
    expect(await teacher.teacher.requests.offer({ id })).toEqual({
      noticed: null,
      level: "A2",
      plan: null,
      price: 1000,
      priceNote: "Цена закреплена",
      slots: [],
      status: "draft",
      saved: false,
    });
    await expect(teacher.teacher.requests.sendOffer({ id })).rejects.toMatchObject({ code: "CONFLICT" });
    for (const call of [
      () => other.teacher.requests.offer({ id }),
      () => other.teacher.requests.saveOffer({ id, ...offerContent }),
      () => other.teacher.requests.sendOffer({ id }),
      () => other.teacher.requests.becomeStudent({ id }),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  });

  it("is sent by a copy: «отправлен», the request «Оффер отправлен»; the page by its token has the offer and nothing else", async () => {
    const id = await newRequest("Публичная");
    await withBrief(id);
    await teacher.teacher.requests.saveOffer({ id, ...offerContent });
    const { url, text } = await teacher.teacher.requests.sendOffer({ id });
    expect(text).toContain("Два раза в неделю");
    expect(text).toContain(url);
    expect((await teacher.teacher.requests.offer({ id })).status).toBe("sent");
    expect((await teacher.teacher.requests.get({ id })).stage).toBe("offer_sent");

    const shown = await anyone().offers.view({ token: tokenOf(url) });
    expect(shown).toEqual({ firstName: "Публичная", contact: "https://t.me/demo_teacher", ...offerContent });
    for (const secret of ["секрет", "Динозавры", "+7 900", "16:00"]) expect(JSON.stringify(shown)).not.toContain(secret);
    expect(text).not.toContain("секрет");
    await expect(anyone().offers.view({ token: "not-a-token" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("takes the token only in a request body: a GET with it in the address is refused, so it never reaches an access log", async () => {
    const id = await newRequest("Тело");
    await withBrief(id);
    await teacher.teacher.requests.saveOffer({ id, ...offerContent });
    const token = tokenOf((await teacher.teacher.requests.sendOffer({ id })).url);
    const base = `http://localhost${ROUTER_ENDPOINT}/offers.view`;

    const inAddress = await handleRouterRequest(new Request(`${base}?input=${encodeURIComponent(JSON.stringify({ token }))}`));
    expect(inAddress.ok).toBe(false);
    expect(await inAddress.text()).not.toContain("Тело");

    const inBody = await handleRouterRequest(
      new Request(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }),
    );
    expect(inBody.ok).toBe(true);
    expect(await inBody.text()).toContain("Тело");
  });

  it("is closed by «Отказ», and the next copy after it is taken back reissues the link under a new token", async () => {
    const id = await newRequest("Перевыпуск");
    await teacher.teacher.requests.saveOffer({ id, ...offerContent });
    const first = (await teacher.teacher.requests.sendOffer({ id })).url;
    await teacher.teacher.requests.move({ id, stage: "declined", reason: "expensive", comment: "" });
    await expect(anyone().offers.view({ token: tokenOf(first) })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(teacher.teacher.requests.sendOffer({ id })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(teacher.teacher.requests.saveOffer({ id, ...offerContent })).rejects.toMatchObject({ code: "CONFLICT" });

    await teacher.teacher.requests.move({ id, stage: "intro_held" });
    const second = (await teacher.teacher.requests.sendOffer({ id })).url;
    expect(second).not.toBe(first);
    await expect(anyone().offers.view({ token: tokenOf(first) })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await anyone().offers.view({ token: tokenOf(second) })).firstName).toBe("Перевыпуск");
    // Sent again unchanged: the same link.
    expect((await teacher.teacher.requests.sendOffer({ id })).url).toBe(second);
  });

  it("is deleted with the request's personal data", async () => {
    const id = await newRequest("Удаляемая");
    await teacher.teacher.requests.saveOffer({ id, ...offerContent });
    const { url } = await teacher.teacher.requests.sendOffer({ id });
    await teacher.teacher.requests.remove({ id });
    await expect(anyone().offers.view({ token: tokenOf(url) })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await db().select().from(clientRequestOffer).where(eq(clientRequestOffer.requestId, id))).toEqual([]);
  });
});

describe("«Стал учеником»", () => {
  it("fills in the card from the request and its brief, accepts the offer, closes its link, and is done once", async () => {
    const id = await newRequest("Новенькая");
    await withBrief(id);
    await teacher.teacher.requests.saveOffer({ id, ...offerContent, level: "A2" });
    const { url } = await teacher.teacher.requests.sendOffer({ id });

    const { studentId } = await teacher.teacher.requests.becomeStudent({ id });
    const card = await teacher.teacher.students.get({ id: studentId });
    expect(card).toMatchObject({
      firstName: "Новенькая",
      status: "active",
      level: "A2",
      age: "9",
      schoolYear: "3",
      interests: "Динозавры",
      gaps: "Боль-секрет\nШкола-секрет",
      timeZone: "Asia/Novosibirsk",
      contacts: expect.objectContaining({ parentMessenger: "+7 900 000-00-50" }),
    });
    const goal = await teacher.teacher.goal.get({ studentId });
    expect(goal.familyGoal).toBe("Цель-секрет\nГлавная метрика: Метрика-секрет");
    const [note] = await teacher.teacher.notes.list({ studentId });
    expect(note?.body).toContain("Удобное время: Вт · 16:00–19:00 (Новосибирск)");
    expect(note?.body).toContain("Итог вводного: A1. Заметка-секрет");

    expect((await teacher.teacher.requests.get({ id })).stage).toBe("became_student");
    expect((await teacher.teacher.requests.offer({ id })).status).toBe("accepted");
    await expect(anyone().offers.view({ token: tokenOf(url) })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(teacher.teacher.requests.becomeStudent({ id })).rejects.toMatchObject({ code: "CONFLICT" });
    // Not moved by hand any more.
    await expect(teacher.teacher.requests.move({ id, stage: "request" })).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Deleting the request erases the request, not the student it became.
    await teacher.teacher.requests.remove({ id });
    expect((await teacher.teacher.students.get({ id: studentId })).firstName).toBe("Новенькая");
  });

  it("works without an offer or a brief once the level is given, and is refused after «Отказ»", async () => {
    const id = await newRequest("Безоффера", "");
    // No offer and no intro: the level is asked for, never made up.
    await expect(teacher.teacher.requests.becomeStudent({ id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await teacher.teacher.requests.get({ id })).stage).toBe("request");
    const { studentId } = await teacher.teacher.requests.becomeStudent({ id, level: "A2" });
    expect(await teacher.teacher.students.get({ id: studentId })).toMatchObject({ firstName: "Безоффера", status: "active", level: "A2" });

    const declined = await newRequest("Отказавшая");
    await teacher.teacher.requests.move({ id: declined, stage: "declined", reason: "time", comment: "" });
    await expect(teacher.teacher.requests.becomeStudent({ id: declined })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("waits for a «Отказ» holding the request, then is refused", async () => {
    const id = await newRequest("Гонка");
    const hold = holdRequest(id);
    await hold.lockTaken;
    const become = teacher.teacher.requests.becomeStudent({ id });
    expect(await stillWaiting(become)).toBe(true);
    hold.release();
    await hold.done;
    await expect(become).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("a send", () => {
  it("waits for a «Отказ» holding the request, then is refused and leaves the link closed", async () => {
    const id = await newRequest("Гонка отправки");
    await teacher.teacher.requests.saveOffer({ id, ...offerContent });
    const hold = holdRequest(id);
    await hold.lockTaken;
    const send = teacher.teacher.requests.sendOffer({ id });
    expect(await stillWaiting(send)).toBe(true);
    hold.release();
    await hold.done;
    await expect(send).rejects.toMatchObject({ code: "CONFLICT" });
    const [row] = await db().select({ hash: clientRequestOffer.linkTokenHash }).from(clientRequestOffer).where(eq(clientRequestOffer.requestId, id));
    expect(row?.hash).toBeNull();
  });
});
