// A textbook's structure (#150): units, and lessons with their page ranges
// in each book, their tracks and videos (by name, #329) and their words. The assistant saves
// one as a draft; the teacher corrects and confirms it, or enters it by hand.
// Only a confirmed structure is used by lessons. Plain data and zod only.
import { z } from "zod";
import { BOOK_KINDS, type BookKind } from "./textbook";

export const MAX_UNITS = 60;
export const MAX_LESSONS_PER_UNIT = 30;
export const MAX_LESSON_TRACKS = 30;
export const MAX_LESSON_VIDEOS = 10;
export const MAX_LESSON_WORDS = 200;

const name = z.string().trim().min(1).max(200);

/** A page range of a book, both ends included, from page 1. */
const range = z
  .object({ from: z.number().int().min(1), to: z.number().int().min(1) })
  .strict()
  .refine((r) => r.from <= r.to, { message: "первая страница больше последней" });

const lesson = z
  .object({
    // Kept across edits, so a lesson planned for a student stays the same lesson; given by the platform when missing.
    id: z.uuid().optional(),
    title: name,
    // A range in each book it has pages in, the teacher's book's too (#415).
    pages: z.partialRecord(z.enum(BOOK_KINDS), range),
    tracks: z.array(name).max(MAX_LESSON_TRACKS),
    // The set's videos the lesson has (#329), by name as tracks are; a structure saved before has none.
    videos: z.array(name).max(MAX_LESSON_VIDEOS).optional(),
    words: z.array(name).max(MAX_LESSON_WORDS),
  })
  .strict();

const unit = z
  .object({ id: z.uuid().optional(), title: name, lessons: z.array(lesson).min(1).max(MAX_LESSONS_PER_UNIT) })
  .strict();

export const structureSchema = z.object({ units: z.array(unit).min(1).max(MAX_UNITS) }).strict();
export type TextbookStructure = z.infer<typeof structureSchema>;
export type StructureLesson = z.infer<typeof lesson>;
/** One lesson of a structure, for outputs that add to it (#291). */
export const structureLessonSchema = lesson;

/** The structure without its ranges in one book (#417): the book was taken off the set; the rest is unchanged. */
export function withoutBook(structure: TextbookStructure, kind: BookKind): TextbookStructure {
  return {
    units: structure.units.map((u) => ({
      ...u,
      lessons: u.lessons.map((l) => ({ ...l, pages: Object.fromEntries(Object.entries(l.pages).filter(([k]) => k !== kind)) })),
    })),
  };
}

/** The structure without one track (#460), by name as the lessons keep it: the track was taken off the set; the rest is unchanged. */
export function withoutTrack(structure: TextbookStructure, track: string): TextbookStructure {
  return {
    units: structure.units.map((u) => ({
      ...u,
      lessons: u.lessons.map((l) => ({ ...l, tracks: l.tracks.filter((t) => t !== track) })),
    })),
  };
}

/** The same structure with a video's name taken off every lesson (#462). */
export function withoutVideo(structure: TextbookStructure, video: string): TextbookStructure {
  return {
    units: structure.units.map((u) => ({
      ...u,
      lessons: u.lessons.map((l) => (l.videos ? { ...l, videos: l.videos.filter((v) => v !== video) } : l)),
    })),
  };
}

/** The titles of the lessons `has` picks, in order, each once: named before a file they use is taken off (#460, #461). */
function lessonTitles(structures: (TextbookStructure | null)[], has: (lesson: StructureLesson) => boolean): string[] {
  return [...new Set(structures.flatMap((s) => s?.units.flatMap((u) => u.lessons.filter(has).map((l) => l.title)) ?? []))];
}

/** The lessons that have a track, by name as they keep it. */
export function lessonsWithTrack(structures: (TextbookStructure | null)[], track: string): string[] {
  return lessonTitles(structures, (l) => l.tracks.includes(track));
}

/** The lessons that have a video, by name as they keep it. */
export function lessonsWithVideo(structures: (TextbookStructure | null)[], video: string): string[] {
  return lessonTitles(structures, (l) => l.videos?.includes(video) ?? false);
}

/** The lessons with a page range in a book. */
export function lessonsWithBook(structures: (TextbookStructure | null)[], kind: BookKind): string[] {
  return lessonTitles(structures, (l) => l.pages[kind] !== undefined);
}

/** The most lessons a confirmation names: a whole course would not fit in it. */
const MAX_NAMED_LESSONS = 15;

/** «1.1, 1.2 и ещё 3»: the lessons as a confirmation names them. */
export function namedLessons(titles: string[]): string {
  const more = titles.length - MAX_NAMED_LESSONS;
  return titles.slice(0, MAX_NAMED_LESSONS).join(", ") + (more > 0 ? ` и ещё ${more}` : "");
}

/** Who wrote a draft: the assistant, or the teacher saving her own edits. */
export const DRAFT_AUTHORS = ["assistant", "teacher"] as const;
export type DraftAuthor = (typeof DRAFT_AUTHORS)[number];

/** One readable line per problem, naming the unit and the lesson. */
export function describeStructureIssue(issue: z.core.$ZodIssue): string {
  const [, u, , l, field, ...rest] = issue.path;
  const where = [
    typeof u === "number" ? `юнит ${u + 1}` : null,
    typeof l === "number" ? `урок ${l + 1}` : null,
    field !== undefined ? [field, ...rest].join(".") : null,
  ].filter(Boolean);
  return `${where.length > 0 ? `${where.join(", ")}: ` : ""}${issue.message}`;
}
