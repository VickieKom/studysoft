"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useRef, useState } from "react";
import { MAX_TRACKS_BYTES } from "@/domain/textbook";
import { lessonsWithTrack, namedLessons, type TextbookStructure } from "@/domain/textbook-structure";
import { Button } from "./button";
import { routerClient } from "./router-client";
import { refusal, shortName, upload } from "./textbook-upload-form";

type Track = { id: string; name: string };
type Props = {
  textbookId: string;
  tracks: Track[];
  /** The confirmed structure and the draft: their lessons are named before a track is taken off. */
  structures: (TextbookStructure | null)[];
};

/** The tracks chosen in the form, one of each name: folders of one course repeat none, and a second would be skipped anyway. */
function chosenOnce(files: File[]): File[] {
  const byName = new Map(files.map((file) => [shortName(file), file]));
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

/**
 * The tracks of a set in «Файлы» (#460): the list, folded until opened, with
 * «Убрать» at each, and «Добавить треки». A track is in the set as soon as it
 * is sent, so an upload that breaks off loses only the rest; choosing the same
 * files again sends only those.
 */
export function TextbookTracks({ textbookId, tracks, structures }: Props) {
  const router = useRouter();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    const chosen = chosenOnce(files);
    if (chosen.length === 0) return setError("Выберите файлы треков");
    const has = new Set(tracks.map((t) => t.name));
    const missing = chosen.filter((file) => !has.has(shortName(file)));
    if (missing.reduce((sum, file) => sum + file.size, 0) > MAX_TRACKS_BYTES) return setError("Треки вместе больше 500 МБ");
    setPending(true);
    let added = 0;
    let present = chosen.length - missing.length;
    const failed: string[] = [];
    let reason: string | null = null;
    for (const [i, file] of missing.entries()) {
      setStatus(`Загружается трек ${i + 1} из ${missing.length}`);
      try {
        const saved = await routerClient.teacher.textbooks.addTrack.mutate({ textbookId, name: shortName(file), file: await upload(file, "track") });
        if (saved.added) added++;
        else present++;
      } catch (caught) {
        failed.push(shortName(file));
        reason ??= refusal(caught);
      }
    }
    setStatus([`Добавлено: ${added}`, ...(present > 0 ? [`Уже есть: ${present}`] : [])].join(". "));
    if (failed.length > 0) {
      setError(`Не загрузились (${failed.length}): ${failed.join(", ")}. ${reason ?? "Выберите те же файлы ещё раз: добавятся только недостающие"}`);
    }
    setFiles([]);
    if (input.current) input.current.value = "";
    setPending(false);
    router.refresh();
  }

  async function remove(track: Track) {
    const lessons = lessonsWithTrack(structures, track.name);
    const used = lessons.length > 0 ? ` Он уберётся и из уроков: ${namedLessons(lessons)}` : "";
    if (!window.confirm(`Убрать трек «${track.name}»?${used}`)) return;
    setError(null);
    setStatus(null);
    setPending(true);
    try {
      await routerClient.teacher.textbooks.removeTrack.mutate({ textbookId, trackId: track.id });
      router.refresh();
    } catch {
      setError(`Не получилось убрать «${track.name}». Попробуйте ещё раз`);
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-label="Треки по порядку" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-semibold">Треки</h3>
        <span className="text-small text-text-secondary">{tracks.length}</span>
      </div>
      {tracks.length > 0 && (
        <details onToggle={(event) => setOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer text-small text-green-600 hover:text-green-700">{open ? "Скрыть треки" : "Показать треки"}</summary>
          {/* The players are there only once opened: each asks for its track's length. */}
          {open && (
            <ul aria-label="Треки" className="mt-3 flex flex-col gap-2">
              {tracks.map((track) => (
                <li key={track.id} className="flex flex-wrap items-center gap-3">
                  <span className="min-w-16 font-semibold">{track.name}</span>
                  <audio controls preload="metadata" src={`/api/files/textbooks/${track.id}`} className="w-full max-w-md" />
                  <Button variant="secondary" disabled={pending} onClick={() => void remove(track)}>
                    Убрать
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      <form onSubmit={add} className="flex flex-col gap-2">
        <label htmlFor={`${id}-tracks`} className="text-small text-text-secondary">
          Файлы треков
        </label>
        <input
          ref={input}
          id={`${id}-tracks`}
          type="file"
          multiple
          disabled={pending}
          accept="audio/*,.mp3,.m4a,.wav,.ogg"
          onChange={(e) => setFiles([...(e.target.files ?? [])])}
        />
        <span className="text-caption text-text-muted">
          Выделите все файлы в папке. Из другой папки добавьте следующим заходом. MP3, M4A, WAV или OGG, вместе до 500 МБ
        </span>
        {status && (
          <p role="status" className="text-small text-text-secondary">
            {status}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-control bg-danger-bg px-3 py-2 text-small text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="secondary" className="self-start" disabled={pending}>
          Добавить треки
        </Button>
      </form>
    </section>
  );
}
