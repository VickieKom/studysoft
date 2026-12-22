"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useRef, useState } from "react";
import { MAX_VIDEO_BYTES } from "@/domain/library";
import { MAX_TRACKS_BYTES } from "@/domain/textbook";
import { lessonsWithTrack, lessonsWithVideo, namedLessons, type TextbookStructure } from "@/domain/textbook-structure";
import { Button } from "./button";
import { routerClient } from "./router-client";
import { takenOffFrom, useUnsaved } from "./textbook-unsaved";
import { isFull, refusal, shortName, upload } from "./textbook-upload-form";

type Media = { id: string; name: string };
type Props = {
  textbookId: string;
  /** The confirmed structure and the draft: their lessons are named before a file is taken off. */
  structures: (TextbookStructure | null)[];
};

const textbooks = routerClient.teacher.textbooks;

const KINDS = {
  track: {
    section: "Треки по порядку",
    title: "Треки",
    one: "трек",
    it: "Он",
    input: "Файлы треков",
    none: "Выберите файлы треков",
    add: "Добавить треки",
    accept: "audio/*,.mp3,.m4a,.wav,.ogg",
    hint: "Выделите все файлы в папке. Из другой папки добавьте следующим заходом. MP3, M4A, WAV или OGG, вместе до 500 МБ",
    tooBig: (files: File[]) => (files.reduce((sum, file) => sum + file.size, 0) > MAX_TRACKS_BYTES ? "Треки вместе больше 500 МБ" : null),
    lessonsWith: lessonsWithTrack,
    send: (input: { textbookId: string; name: string; file: string }) => textbooks.addTrack.mutate(input),
    takeOff: (textbookId: string, id: string) => textbooks.removeTrack.mutate({ textbookId, trackId: id }),
  },
  video: {
    section: "Видео учебника",
    title: "Видео",
    one: "видео",
    it: "Оно",
    input: "Файлы видео",
    none: "Выберите файлы видео",
    add: "Добавить видео",
    accept: "video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov",
    hint: "MP4, WebM или MOV, каждое до 200 МБ. Урок видео отмечается в структуре. Ответы ученика остаются, когда видео убрано",
    tooBig: (files: File[]) => {
      const huge = files.find((file) => file.size > MAX_VIDEO_BYTES);
      return huge ? `${huge.name}: Видео больше 200 МБ` : null;
    },
    lessonsWith: lessonsWithVideo,
    send: (input: { textbookId: string; name: string; file: string }) => textbooks.addVideo.mutate(input),
    takeOff: (textbookId: string, id: string) => textbooks.removeVideo.mutate({ textbookId, videoId: id }),
  },
} as const;

/** The files chosen in the form, one of each name: folders of one course repeat none, and a second would be skipped anyway. */
function chosenOnce(files: File[]): File[] {
  const byName = new Map(files.map((file) => [shortName(file), file]));
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

/**
 * Adding files of a kind to a set and taking one off. A file is in the set as
 * soon as it is sent, so an upload that breaks off loses only the rest;
 * choosing the same files again sends only those. Once the set is at a limit,
 * the files left are not uploaded (#472).
 */
function useMedia(kind: keyof typeof KINDS, { textbookId, structures }: Props, media: Media[]) {
  const words = KINDS[kind];
  const router = useRouter();
  const unsavedRef = useUnsaved();
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Sends the files the set does not have; true when it tried, so the form is emptied. */
  async function add(files: File[]): Promise<boolean> {
    setError(null);
    setStatus(null);
    const chosen = chosenOnce(files);
    const has = new Set(media.map((m) => m.name));
    const missing = chosen.filter((file) => !has.has(shortName(file)));
    const wrong = chosen.length === 0 ? words.none : words.tooBig(missing);
    if (wrong) {
      setError(wrong);
      return false;
    }
    setPending(true);
    let added = 0;
    let present = chosen.length - missing.length;
    const failed: string[] = [];
    let reason: string | null = null;
    let limit: string | null = null;
    for (const [i, file] of missing.entries()) {
      setStatus(`Загружается ${words.one} ${i + 1} из ${missing.length}`);
      try {
        const saved = await words.send({ textbookId, name: shortName(file), file: await upload(file, kind) });
        if (saved.added) added++;
        else present++;
      } catch (caught) {
        if (isFull(caught)) {
          limit = refusal(caught);
          failed.push(...missing.slice(i).map(shortName));
          break;
        }
        failed.push(shortName(file));
        reason ??= refusal(caught);
      }
    }
    setStatus([`Добавлено: ${added}`, ...(present > 0 ? [`Уже есть: ${present}`] : [])].join(". "));
    if (failed.length > 0) {
      const why = [reason, limit].filter((r) => r !== null).join(". ");
      setError(`Не загрузились (${failed.length}): ${failed.join(", ")}. ${why || "Выберите те же файлы ещё раз: добавятся только недостающие"}`);
    }
    setPending(false);
    router.refresh();
    return true;
  }

  async function remove(file: Media) {
    const used = takenOffFrom(
      structures,
      unsavedRef.current,
      (of) => words.lessonsWith(of, file.name),
      (lessons) => `${words.it} уберётся и из уроков: ${namedLessons(lessons)}`,
    );
    if (!window.confirm(`Убрать ${words.one} «${file.name}»?${used}`)) return;
    setError(null);
    setStatus(null);
    setPending(true);
    try {
      await words.takeOff(textbookId, file.id);
      unsavedRef.current?.without({ kind, name: file.name });
      router.refresh();
    } catch (caught) {
      setError(refusal(caught) ?? `Не получилось убрать «${file.name}». Попробуйте ещё раз`);
    } finally {
      setPending(false);
    }
  }

  return { words, pending, status, error, add, remove };
}

type MediaState = ReturnType<typeof useMedia>;

function MediaForm({ words, pending, status, error, add }: MediaState) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await add(files))) return;
    setFiles([]);
    if (input.current) input.current.value = "";
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <label htmlFor={id} className="text-small text-text-secondary">
        {words.input}
      </label>
      <input ref={input} id={id} type="file" multiple disabled={pending} accept={words.accept} onChange={(e) => setFiles([...(e.target.files ?? [])])} />
      <span className="text-caption text-text-muted">{words.hint}</span>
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
        {words.add}
      </Button>
    </form>
  );
}

function Heading({ title, count }: { title: string; count: number }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <h3 className="font-semibold">{title}</h3>
      <span className="text-small text-text-secondary">{count}</span>
    </div>
  );
}

/** The tracks of a set in «Файлы» (#460): the list, folded until opened, with «Убрать» at each, and «Добавить треки». */
export function TextbookTracks({ tracks, ...props }: Props & { tracks: Media[] }) {
  const media = useMedia("track", props, tracks);
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={media.words.section} className="flex flex-col gap-3">
      <Heading title={media.words.title} count={tracks.length} />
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
                  <Button variant="secondary" disabled={media.pending} onClick={() => void media.remove(track)}>
                    Убрать
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      <MediaForm {...media} />
    </section>
  );
}

/** The videos of a set in «Файлы» (#462), too heavy to keep for good: «Убрать» at each once its lesson is over, and «Добавить видео». */
export function TextbookVideos({ videos, ...props }: Props & { videos: Media[] }) {
  const media = useMedia("video", props, videos);
  return (
    <section aria-label={media.words.section} className="flex flex-col gap-3">
      <Heading title={media.words.title} count={videos.length} />
      {videos.length > 0 && (
        <ul aria-label="Видео" className="flex flex-col gap-3">
          {videos.map((video) => (
            <li key={video.id} className="flex flex-col items-start gap-2">
              <span className="font-semibold">{video.name}</span>
              {/* biome-ignore lint/a11y/useMediaCaption: a textbook's video comes without captions */}
              <video controls playsInline preload="metadata" src={`/api/files/textbooks/${video.id}`} className="w-full max-w-xl rounded-card border border-border bg-black" />
              <Button variant="secondary" disabled={media.pending} onClick={() => void media.remove(video)}>
                Убрать
              </Button>
            </li>
          ))}
        </ul>
      )}
      <MediaForm {...media} />
    </section>
  );
}
