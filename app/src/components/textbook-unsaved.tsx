"use client";

import { createContext, type ReactNode, type RefObject, useContext, useRef } from "react";
import type { TextbookStructure } from "@/domain/textbook-structure";

/** A file of a set as its lessons name it: a book by its kind, a track or a video by its name. */
export type SetFile = { kind: "book" | "track" | "video"; name: string };

/** The structure editor's edits not saved yet, and how a file taken off leaves them. */
export type Unsaved = { structure: TextbookStructure; without: (file: SetFile) => void };

const UnsavedContext = createContext<RefObject<Unsaved | null>>({ current: null });

/**
 * Tells «Файлы» of a textbook's page what its structure editor has not saved
 * (#468): taking off a file the saved lessons use makes the editor anew.
 */
export function TextbookUnsaved({ children }: { children: ReactNode }) {
  return <UnsavedContext value={useRef<Unsaved | null>(null)}>{children}</UnsavedContext>;
}

export const useUnsaved = () => useContext(UnsavedContext);

/**
 * The end of the question before a file is taken off: the lessons that use
 * it, those of the unsaved edits too, and that the edits go when a saved
 * lesson is one of them.
 */
export function takenOffFrom(
  saved: (TextbookStructure | null)[],
  unsaved: Unsaved | null,
  lessonsWith: (structures: (TextbookStructure | null)[]) => string[],
  named: (lessons: string[]) => string,
): string {
  const lessons = lessonsWith(unsaved ? [...saved, unsaved.structure] : saved);
  return [
    ...(lessons.length > 0 ? [named(lessons)] : []),
    ...(unsaved && lessonsWith(saved).length > 0
      ? ["Несохранённые изменения в юнитах и уроках пропадут: чтобы оставить их, сначала нажмите «Сохранить черновик»"]
      : []),
  ]
    .map((part) => ` ${part}`)
    .join(".");
}
