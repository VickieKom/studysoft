// The book lessons covered in one meeting (#494). They are written on the
// lesson as one text, `lesson.unit`, in the book's order, and read back
// against the labels of the student's textbook. Pure functions only.
import { MAX_STAGES } from "./lesson-plan";

/** The most book lessons one meeting covers: every stage of its plan may be one. */
export const MAX_COVERED_LESSONS = MAX_STAGES;

const SEPARATOR = "; ";

/** The labels of the covered lessons as the lesson keeps them; null when the book was not covered. */
export function coveredText(labels: string[]): string | null {
  return labels.length > 0 ? labels.join(SEPARATOR) : null;
}

/**
 * The covered lessons a text names, or none when any part of it is not a
 * lesson of the book: what the teacher typed by hand is not read as covered.
 * Matched by whole labels, as a label may have the separator in it.
 */
export function coveredLabels(text: string, labels: string[]): string[] {
  if (labels.includes(text)) return [text];
  for (const label of labels) {
    if (!text.startsWith(label + SEPARATOR)) continue;
    const rest = coveredLabels(text.slice(label.length + SEPARATOR.length), labels);
    if (rest.length > 0) return [label, ...rest];
  }
  return [];
}

/** The lesson after this one in the book; the last one at the end, the first when the lesson is not in the book. */
export function lessonAfter<T extends { id: string }>(lessons: T[], id: string | undefined): T | undefined {
  return lessons[Math.min(lessons.findIndex((l) => l.id === id) + 1, lessons.length - 1)];
}
