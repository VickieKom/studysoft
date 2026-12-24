"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { BOOK_LABELS, type BookKind, isStageBook, MAX_BOOK_BYTES } from "@/domain/textbook";
import { lessonsWithBook, namedLessons, type TextbookStructure } from "@/domain/textbook-structure";
import { Button } from "./button";
import { routerClient } from "./router-client";
import { takenOffFrom, useUnsaved } from "./textbook-unsaved";
import { refusal, upload } from "./textbook-upload-form";

/** Runs a change of a set's books and shows it: whether it runs, and what the teacher reads when it fails. */
function useChange() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function change(run: () => Promise<unknown>) {
    setError(null);
    setPending(true);
    try {
      await run();
      router.refresh();
    } catch (caught) {
      setError(refusal(caught) ?? "Не получилось. Попробуйте ещё раз");
    } finally {
      setPending(false);
    }
  }
  return { pending, error, setError, change };
}

/** Why a chosen file is not sent, or null when it can be. */
function unfit(file: File | null, kind: BookKind): string | null {
  if (!file) return `Выберите PDF ${BOOK_LABELS[kind]}`;
  return file.size > MAX_BOOK_BYTES ? "Книга больше 300 МБ" : null;
}

function ErrorLine({ children }: { children: string }) {
  return (
    <p role="alert" className="rounded-control bg-danger-bg px-3 py-2 text-small text-danger">
      {children}
    </p>
  );
}

/** «Добавить» of a book the set has none of (#414, any book #461); the page then shows it as it renders. */
export function TextbookAddBook({ textbookId, kind }: { textbookId: string; kind: BookKind }) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const { pending, error, setError, change } = useChange();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = unfit(file, kind);
    if (!file || reason) return setError(reason);
    void change(async () =>
      routerClient.teacher.textbooks.addBook.mutate({ textbookId, kind, name: file.name, file: await upload(file, "book") }),
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <label htmlFor={`${id}-add`} className="text-small text-text-secondary">
        {BOOK_LABELS[kind]} (PDF)
      </label>
      <input id={`${id}-add`} type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      {!isStageBook(kind) && (
        <span className="text-caption text-text-muted">Видна только вам: на странице учебника и при подготовке, на сцену не выводится</span>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
      <Button type="submit" variant="secondary" className="self-start" disabled={pending}>
        {pending ? "Загружается…" : `Добавить ${BOOK_LABELS[kind]}`}
      </Button>
    </form>
  );
}

/**
 * «Заменить» and «Убрать» of a book of the set (#417, any book #461): a new
 * PDF in its place, the structure kept; or the book off the set and its
 * ranges off the lessons, named before the teacher confirms. A book
 * that has to stay (`whyBookStays`) has no «Убрать».
 */
export function TextbookBookActions({
  textbookId,
  kind,
  stays,
  structures,
}: {
  textbookId: string;
  kind: BookKind;
  /** The book can only be replaced. */
  stays: boolean;
  /** The confirmed structure and the draft: their lessons are named before the book is taken off. */
  structures: (TextbookStructure | null)[];
}) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const { pending, error, setError, change } = useChange();
  const unsavedRef = useUnsaved();

  function replace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = unfit(file, kind);
    if (!file || reason) return setError(reason);
    void change(async () =>
      routerClient.teacher.textbooks.replaceBook.mutate({ textbookId, kind, name: file.name, file: await upload(file, "book") }),
    );
  }

  function remove() {
    const used = takenOffFrom(
      structures,
      unsavedRef.current,
      (of) => lessonsWithBook(of, kind),
      (lessons) => `Её страницы уберутся и из уроков: ${namedLessons(lessons)}`,
    );
    if (!window.confirm(`Убрать ${BOOK_LABELS[kind]}?${used}`)) return;
    void change(async () => {
      await routerClient.teacher.textbooks.removeBook.mutate({ textbookId, kind });
      unsavedRef.current?.without({ kind: "book", name: kind });
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <form onSubmit={replace} className="flex flex-wrap items-end gap-3">
        <span className="flex flex-col gap-1">
          <label htmlFor={`${id}-replace`} className="text-small text-text-secondary">
            Новый {BOOK_LABELS[kind]} (PDF)
          </label>
          <input id={`${id}-replace`} type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </span>
        <Button type="submit" variant="secondary" disabled={pending}>
          Заменить
        </Button>
        {!stays && (
          <Button variant="secondary" disabled={pending} onClick={remove}>
            Убрать
          </Button>
        )}
      </form>
      {error && <ErrorLine>{error}</ErrorLine>}
    </div>
  );
}
