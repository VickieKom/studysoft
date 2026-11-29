// The offer for the parent and «Стал учеником» (#340). After the intro the
// teacher writes «Оффер» on a request; its price, the note on fixing it and
// her contact for parents come from «Оффер» in «Настройки», set once. Copying
// its link or its text sends it: a draft becomes «отправлен», and a request
// not yet that far moves to «Оффер отправлен». The parent opens the link
// without signing in and reads the offer only, never the brief or the notes.
// «Отказ» and «Стал учеником» close the link.
//
// «Стал учеником» is there at any stage but «Отказ», with or without an offer
// (product owner, 2026-11-29). It gives the child the card the intro made
// (#338) an ordinary status, or makes one, filled in from the request and its
// brief; the request stays «Стал учеником» and keeps its source for the
// metrics (#341). The teacher's only; the offer's page reads through
// `offerByToken` alone.
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { cardFromBrief, introNote, offerText, type OfferContent } from "../../domain/offer";
import type { OfferStatus } from "../../domain/requests";
import type { Level } from "../../domain/student";
import { deriveOfferToken, offerTokenHash, offerUrl } from "../access/offer-links";
import { teacherTimeZone } from "../access/settings";
import type { Database } from "../db/client";
import { clientRequest, clientRequestOffer, contact, lesson, note, student, teacher } from "../db/schema";
import { requestBrief } from "./brief";

type Tx = Pick<Database, "select" | "insert" | "update" | "delete">;

/** «Оффер» in «Настройки»: null where nothing is set. */
export type OfferSettings = { price: number | null; priceNote: string | null; parentContact: string | null };

export async function offerSettings(database: Database, teacherId: string): Promise<OfferSettings> {
  const [row] = await database
    .select({ price: teacher.offerPrice, priceNote: teacher.offerPriceNote, parentContact: teacher.parentContact })
    .from(teacher)
    .where(eq(teacher.id, teacherId));
  if (!row) throw new Error("offerSettings: no such teacher");
  return row;
}

export async function saveOfferSettings(database: Database, teacherId: string, settings: OfferSettings): Promise<void> {
  await database
    .update(teacher)
    .set({ offerPrice: settings.price, offerPriceNote: settings.priceNote, parentContact: settings.parentContact, updatedAt: new Date() })
    .where(eq(teacher.id, teacherId));
}

/** The stages from which an offer can no longer be written or sent. */
const CLOSED_STAGES = ["declined", "became_student"];
/** The stages a sent offer moves a request on from. */
const BEFORE_OFFER = ["request", "intro_booked", "intro_held"];

const offerColumns = {
  noticed: clientRequestOffer.noticed,
  level: clientRequestOffer.level,
  plan: clientRequestOffer.plan,
  price: clientRequestOffer.price,
  priceNote: clientRequestOffer.priceNote,
  slots: clientRequestOffer.slots,
  status: clientRequestOffer.status,
};

const live = (teacherId: string, id: string) => and(eq(clientRequest.id, id), eq(clientRequest.teacherId, teacherId), isNull(clientRequest.deletedAt));

export type OfferView = OfferContent & { status: OfferStatus; saved: boolean };

/**
 * The request's offer as saved; before the first save, the level of the
 * intro and the price and its note from «Настройки». Null when there is no
 * such request of this teacher.
 */
export async function requestOffer(database: Database, teacherId: string, requestId: string): Promise<OfferView | null> {
  const [request] = await database.select({ introLevel: clientRequest.introLevel }).from(clientRequest).where(live(teacherId, requestId));
  if (!request) return null;
  const [row] = await database
    .select(offerColumns)
    .from(clientRequestOffer)
    .where(and(eq(clientRequestOffer.requestId, requestId), eq(clientRequestOffer.teacherId, teacherId)));
  if (row) return { ...(row as Omit<OfferView, "saved">), slots: row.slots as string[], saved: true };
  const settings = await offerSettings(database, teacherId);
  return {
    noticed: null,
    level: request.introLevel as Level | null,
    plan: null,
    price: settings.price,
    priceNote: settings.priceNote,
    slots: [],
    status: "draft",
    saved: false,
  };
}

/** Saves the offer whole. "closed" after «Отказ» or «Стал учеником». */
export async function saveOffer(database: Database, teacherId: string, requestId: string, offer: OfferContent): Promise<"saved" | "closed" | "not_found"> {
  return database.transaction(async (tx) => {
    const [request] = await tx.select({ stage: clientRequest.stage }).from(clientRequest).where(live(teacherId, requestId)).for("update");
    if (!request) return "not_found" as const;
    if (CLOSED_STAGES.includes(request.stage)) return "closed" as const;
    await tx
      .insert(clientRequestOffer)
      .values({ requestId, teacherId, ...offer })
      .onConflictDoUpdate({ target: clientRequestOffer.requestId, set: { ...offer, updatedAt: sql`now()` }, setWhere: eq(clientRequestOffer.teacherId, teacherId) });
    return "saved" as const;
  });
}

/**
 * «Ссылка на оффер» and «Текст для мессенджера»: the link's address and the
 * offer as text. Sends the offer — a draft becomes «отправлен», a request not
 * yet that far moves to «Оффер отправлен» — and reopens a link closed by a
 * «Отказ» taken back, under a new token. The request is locked first, so a
 * «Отказ» or «Стал учеником» at the same moment either waits for it or closes
 * the link after it. "unsaved" before the offer is saved.
 */
export async function sendOffer(
  database: Database,
  teacherId: string,
  requestId: string,
): Promise<{ url: string; text: string } | "unsaved" | "closed" | "not_found"> {
  return database.transaction(async (tx) => {
    const [request] = await tx
      .select({ firstName: clientRequest.firstName, stage: clientRequest.stage })
      .from(clientRequest)
      .where(live(teacherId, requestId))
      .for("update");
    if (!request?.firstName) return "not_found" as const;
    if (CLOSED_STAGES.includes(request.stage)) return "closed" as const;
    const [offer] = await tx
      .select({ ...offerColumns, generation: clientRequestOffer.linkGeneration, revokedAt: clientRequestOffer.linkRevokedAt })
      .from(clientRequestOffer)
      .where(and(eq(clientRequestOffer.requestId, requestId), eq(clientRequestOffer.teacherId, teacherId)));
    if (!offer) return "unsaved" as const;

    const generation = offer.revokedAt ? offer.generation + 1 : offer.generation;
    const token = deriveOfferToken(requestId, generation);
    await tx
      .update(clientRequestOffer)
      .set({
        linkGeneration: generation,
        linkTokenHash: offerTokenHash(token),
        linkRevokedAt: null,
        status: offer.status === "draft" ? "sent" : offer.status,
        updatedAt: new Date(),
      })
      .where(eq(clientRequestOffer.requestId, requestId));
    if (BEFORE_OFFER.includes(request.stage)) {
      await tx.update(clientRequest).set({ stage: "offer_sent", updatedAt: new Date() }).where(live(teacherId, requestId));
    }
    const url = offerUrl(token);
    return { url, text: offerText(request.firstName, { ...offer, level: offer.level as Level | null, slots: offer.slots as string[] }, url) };
  });
}

/** The teacher sets «отправлен», «принят» or «отказ». False when there is no such offer of this teacher. */
export async function setOfferStatus(database: Database, teacherId: string, requestId: string, status: Exclude<OfferStatus, "draft">): Promise<boolean> {
  const rows = await database
    .update(clientRequestOffer)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(clientRequestOffer.requestId, requestId), eq(clientRequestOffer.teacherId, teacherId)))
    .returning({ id: clientRequestOffer.requestId });
  return rows.length > 0;
}

/** Closes the request's offer link: «Отказ», «Стал учеником», «Удалить заявку». Run it in their transaction. */
export async function closeOfferLink(tx: Tx, teacherId: string, requestId: string): Promise<void> {
  await tx
    .update(clientRequestOffer)
    .set({ linkRevokedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(clientRequestOffer.requestId, requestId), eq(clientRequestOffer.teacherId, teacherId), isNull(clientRequestOffer.linkRevokedAt)));
}

/** What the parent sees by the offer's link: the child's first name, the offer, the teacher's contact. Nothing else. */
export type PublicOffer = OfferContent & { firstName: string; contact: string | null };

/**
 * The offer behind a link, or null when the token is unknown, closed, of an
 * older generation, or its request is deleted, declined or a student — all
 * look the same to the caller.
 */
export async function offerByToken(database: Database, token: string): Promise<PublicOffer | null> {
  const [row] = await database
    .select({ ...offerColumns, firstName: clientRequest.firstName, contact: teacher.parentContact })
    .from(clientRequestOffer)
    .innerJoin(clientRequest, and(eq(clientRequest.id, clientRequestOffer.requestId), isNull(clientRequest.deletedAt)))
    .innerJoin(teacher, eq(teacher.id, clientRequestOffer.teacherId))
    .where(and(eq(clientRequestOffer.linkTokenHash, offerTokenHash(token)), isNull(clientRequestOffer.linkRevokedAt), sql`${clientRequest.stage} NOT IN ('declined', 'became_student')`));
  if (!row?.firstName) return null;
  return {
    firstName: row.firstName,
    contact: row.contact,
    noticed: row.noticed,
    level: row.level as Level | null,
    plan: row.plan,
    price: row.price,
    priceNote: row.priceNote,
    slots: row.slots as string[],
  };
}

/**
 * «Стал учеником»: the child's card, filled in from the request and its
 * brief (product owner, 2026-11-22) — the first name, the age, the school
 * year, the parent's contact, the level (the offer's, else the intro's);
 * «Интересы», «Цель семьи» and «Пробелы» from the brief; the whole brief and
 * the intro's notes as a note dated the intro; the status «Занимается»; the
 * family's time zone when the brief has one. The card the intro made (#338)
 * becomes it; without an intro a new one is made. An offer becomes «принят»
 * and its link is closed. The request is locked first, so two presses make
 * one student and a «Отказ» at the same moment either waits or wins.
 */
export async function becomeStudent(
  database: Database,
  teacherId: string,
  requestId: string,
  chosenLevel: Level | null,
): Promise<{ studentId: string } | "declined" | "done" | "no_level" | "not_found"> {
  const brief = await requestBrief(database, teacherId, requestId);
  const zone = await teacherTimeZone(database, teacherId);
  return database.transaction(async (tx) => {
    const [request] = await tx
      .select({
        firstName: clientRequest.firstName,
        age: clientRequest.age,
        schoolYear: clientRequest.schoolYear,
        contact: clientRequest.contact,
        stage: clientRequest.stage,
        studentId: clientRequest.studentId,
        introLevel: clientRequest.introLevel,
        introNotes: clientRequest.introNotes,
      })
      .from(clientRequest)
      .where(live(teacherId, requestId))
      .for("update");
    if (!request?.firstName) return "not_found" as const;
    if (request.stage === "declined") return "declined" as const;
    if (request.stage === "became_student") return "done" as const;

    const [offer] = await tx
      .select({ level: clientRequestOffer.level })
      .from(clientRequestOffer)
      .where(and(eq(clientRequestOffer.requestId, requestId), eq(clientRequestOffer.teacherId, teacherId)));
    // The offer's level, else the intro's, else the one the teacher chose at
    // «Стал учеником»; never made up (product owner, 2026-11-29).
    const level = (offer?.level ?? request.introLevel ?? chosenLevel) as Level | null;
    if (!level) return "no_level" as const;
    const fromBrief = brief?.saved ? cardFromBrief(brief) : { interests: null, familyGoal: null, gaps: null };
    const card = {
      firstName: request.firstName,
      level,
      status: "active",
      timeZone: brief?.saved ? brief.convenientTime.timeZone : zone,
      age: request.age === null ? null : String(request.age),
      schoolYear: request.schoolYear,
      ...fromBrief,
      updatedAt: new Date(),
    };

    let studentId = request.studentId;
    if (studentId) {
      await tx
        .update(student)
        .set(card)
        .where(and(eq(student.id, studentId), eq(student.teacherId, teacherId)));
    } else {
      const [made] = await tx.insert(student).values({ teacherId, ...card }).returning({ id: student.id });
      if (!made) throw new Error("becomeStudent: insert returned no row");
      studentId = made.id;
    }
    if (request.contact) {
      await tx
        .insert(contact)
        .values({ teacherId, studentId, parentMessenger: request.contact })
        .onConflictDoUpdate({ target: contact.studentId, set: { parentMessenger: request.contact, updatedAt: sql`now()` }, setWhere: eq(contact.teacherId, teacherId) });
    }

    // Dated the intro the brief was filled in at: the latest held one, else now.
    const [held] = await tx
      .select({ startsAt: lesson.startsAt })
      .from(lesson)
      .where(and(eq(lesson.studentId, studentId), eq(lesson.teacherId, teacherId), eq(lesson.kind, "intro"), inArray(lesson.status, ["held"])))
      .orderBy(desc(lesson.startsAt))
      .limit(1);
    await tx.insert(note).values({
      teacherId,
      studentId,
      body: introNote(brief?.saved ? brief : null, { level: request.introLevel as Level | null, notes: request.introNotes }),
      ...(held ? { createdAt: held.startsAt } : {}),
    });

    await tx
      .update(clientRequestOffer)
      .set({ status: "accepted", updatedAt: new Date() })
      .where(and(eq(clientRequestOffer.requestId, requestId), eq(clientRequestOffer.teacherId, teacherId)));
    await closeOfferLink(tx, teacherId, requestId);
    await tx
      .update(clientRequest)
      .set({ stage: "became_student", studentId, declineReason: null, declineComment: null, updatedAt: new Date() })
      .where(live(teacherId, requestId));
    return { studentId };
  });
}
