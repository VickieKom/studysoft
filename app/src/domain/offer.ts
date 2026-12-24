// The offer for the parent and «Стал учеником» (#340): the offer's content,
// its text for a messenger, and what the student's card takes from the
// request's brief. Shared by the screens and the server. Plain data, zod and
// pure functions only.
import { z } from "zod";
import type { BriefAnswer, BriefKey, BriefQuestion, ConvenientTime } from "./brief";
import { MAX_OFFER_PRICE, MAX_OFFER_SLOT_LENGTH, MAX_OFFER_SLOTS, MAX_OFFER_TEXT_LENGTH } from "./requests";
import { LEVELS, type Level, timeZoneLabel } from "./student";

/** Trimmed; empty for none. */
const optional = (max: number) =>
  z
    .string()
    .max(max)
    .transform((value) => value.trim() || null);

/** What the teacher writes in «Оффер». */
export const offerContentSchema = z
  .object({
    noticed: optional(MAX_OFFER_TEXT_LENGTH),
    level: z.enum(LEVELS).nullable(),
    plan: optional(MAX_OFFER_TEXT_LENGTH),
    price: z.number().int().min(0).max(MAX_OFFER_PRICE).nullable(),
    priceNote: optional(MAX_OFFER_TEXT_LENGTH),
    slots: z.array(z.string().trim().min(1).max(MAX_OFFER_SLOT_LENGTH)).max(MAX_OFFER_SLOTS),
  })
  .strict();
export type OfferContent = { noticed: string | null; level: Level | null; plan: string | null; price: number | null; priceNote: string | null; slots: string[] };

/** «1000 ₽ за занятие». */
export const priceLine = (price: number) => `${price} ₽ за занятие`;

/** The offer as text for a messenger, ending with the link to its page. */
export function offerText(firstName: string, offer: OfferContent, url: string): string {
  const lines = [`Предложение по занятиям — ${firstName}`];
  if (offer.noticed) lines.push(`Что я заметила: ${offer.noticed}`);
  if (offer.level) lines.push(`Уровень: ${offer.level}`);
  if (offer.plan) lines.push(`План: ${offer.plan}`);
  if (offer.price !== null) lines.push(`Цена: ${priceLine(offer.price)}`);
  if (offer.priceNote) lines.push(offer.priceNote);
  if (offer.slots.length > 0) lines.push(`Время, которое я предлагаю: ${offer.slots.join("; ")}`);
  lines.push(`Подробнее: ${url}`);
  return lines.join("\n");
}

/** One answer of the brief as text: the ticked choices, then the note. */
export function answerText(answer: BriefAnswer | undefined): string {
  if (!answer) return "";
  return [...answer.choices, answer.note.trim()].filter((part) => part.length > 0).join(", ");
}

/** «Удобное время» as text: «Вт, Чт · 16:00–19:00 (Москва)»; empty when nothing is set. */
export function convenientTimeText(time: ConvenientTime): string {
  if (time.days.length === 0 && time.ranges.length === 0) return "";
  const parts = [time.days.join(", "), time.ranges.map((r) => `${r.from}–${r.to}`).join(", ")].filter((part) => part.length > 0);
  return `${parts.join(" · ")} (${timeZoneLabel(time.timeZone)})`;
}

export type BriefForCard = { questions: BriefQuestion[]; answers: Record<string, BriefAnswer>; convenientTime: ConvenientTime };

/** The answer to the starting set's question of this key, as text. */
function byKey(brief: BriefForCard, key: BriefKey): string {
  const question = brief.questions.find((q) => q.key === key);
  return question ? answerText(brief.answers[question.id]) : "";
}

/**
 * What the card takes from the brief (product owner, 2026-11-22):
 * «Интересы ребёнка» → «Интересы»; «Цели» and «Главная метрика» → «Цель
 * семьи»; «Боли» and «Проблемы в школе» → «Пробелы». Null for nothing.
 */
export function cardFromBrief(brief: BriefForCard): { interests: string | null; familyGoal: string | null; gaps: string | null } {
  const goals = byKey(brief, "goals");
  const measure = byKey(brief, "measure");
  const familyGoal = [goals, measure && `Главная метрика: ${measure}`].filter((part) => part.length > 0).join("\n");
  const gaps = [byKey(brief, "pains"), byKey(brief, "school")].filter((part) => part.length > 0).join("\n");
  const interests = byKey(brief, "interests");
  return { interests: interests || null, familyGoal: familyGoal || null, gaps: gaps || null };
}

/**
 * The note «Стал учеником» leaves on the card: the whole brief, every
 * question answered, «Удобное время», and the intro's level and notes.
 */
/** As long as a note the teacher writes can be (the notes procedure's limit), so the note stays editable. */
export const MAX_INTRO_NOTE_LENGTH = 20_000;

export function introNote(brief: BriefForCard | null, intro: { level: Level | null; notes: string | null }): string {
  const lines = ["Бриф вводного"];
  if (brief) {
    for (const question of brief.questions) {
      const text = answerText(brief.answers[question.id]);
      if (text) lines.push(`${question.text}: ${text}`);
    }
    const time = convenientTimeText(brief.convenientTime);
    if (time) lines.push(`Удобное время: ${time}`);
  }
  const outcome = [intro.level, intro.notes?.trim()].filter((part) => part).join(". ");
  if (outcome) lines.push(`Итог вводного: ${outcome}`);
  const note = lines.join("\n");
  return note.length > MAX_INTRO_NOTE_LENGTH ? `${note.slice(0, MAX_INTRO_NOTE_LENGTH - 1)}…` : note;
}
