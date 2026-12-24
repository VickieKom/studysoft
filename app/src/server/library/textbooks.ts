// Textbook sets (#156): the teacher uploads the books (PDF) and the folder
// of tracks; each book's pages are rendered to images in the background with
// poppler's pdftoppm (architecture, section 5: deterministic, no AI). A set
// and everything in it are the teacher's only.
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";
import { BOOK_KINDS, BOOK_LABELS, type BookKind, MAX_TEXTBOOK_VIDEOS, MAX_TRACKS, MAX_TRACKS_BYTES, type RenderStatus, whyBookStays } from "../../domain/textbook";
import { openBlob, saveBlob } from "../blob/store";
import type { Database } from "../db/client";
import { blob, textbook, textbookFile, textbookPage } from "../db/schema";
import { type TextbookStructure, withoutBook, withoutTrack, withoutVideo } from "../../domain/textbook-structure";

const run = promisify(execFile);

/** A PDF starts with its version line. */
export function sniffPdf(head: Uint8Array): string | null {
  return String.fromCharCode(...head.slice(0, 5)) === "%PDF-" ? "application/pdf" : null;
}

/** A track: MP3 (frames or an ID3 tag), M4A (an ISO box), WAV or Ogg, as a task's recording is (#127). */
export function sniffTrack(head: Uint8Array): string | null {
  const ascii = (offset: number, length: number) => String.fromCharCode(...head.slice(offset, offset + length));
  if (ascii(0, 3) === "ID3" || (head[0] === 0xff && ((head[1] ?? 0) & 0xe0) === 0xe0)) return "audio/mpeg";
  if (ascii(4, 4) === "ftyp") return "audio/mp4";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WAVE") return "audio/wav";
  if (ascii(0, 4) === "OggS") return "audio/ogg";
  return null;
}

/**
 * This server process. A book left "rendering" by another process — one
 * that stopped or restarted mid-way — reads as failed and can be tried again
 * (architecture, failure modes).
 */
export const BOOT_ID = crypto.randomUUID();

/**
 * A book's status as the teacher sees it. "queued" — saved, its rendering
 * about to start — reads as rendering; a rendering or a queue left by a
 * process that has stopped reads as failed.
 */
function statusOf(row: { renderStatus: string | null; renderBoot: string | null }): RenderStatus {
  if ((row.renderStatus === "rendering" || row.renderStatus === "queued") && row.renderBoot !== BOOT_ID) return "failed";
  if (row.renderStatus === "queued") return "rendering";
  return (row.renderStatus ?? "failed") as RenderStatus;
}

export type NewTextbook = {
  title: string;
  level: string;
  books: { kind: BookKind; name: string; file: string }[];
  tracks: { name: string; file: string }[];
  /** The set's videos (#329), each uploaded as a library video is: MP4, WebM or MOV, at most 200 MB. */
  videos: { name: string; file: string }[];
};

/**
 * Saves a set whose files were uploaded first (`/api/files/textbooks`) and
 * returns its id, or a message the teacher reads. Each file must be this
 * teacher's, of its kind, and not in another set; the tracks together stay
 * within 500 MB. The books' rendering starts after it is saved.
 */
export async function createTextbook(db: Database, teacherId: string, input: NewTextbook): Promise<{ id: string } | { error: string }> {
  if (input.books.length === 0) return { error: "Добавьте хотя бы одну книгу в PDF" };
  if (new Set(input.books.map((b) => b.kind)).size !== input.books.length) return { error: "Каждая книга — один файл" };
  if (input.tracks.length > MAX_TRACKS) return { error: `Не больше ${MAX_TRACKS} треков` };
  if (input.videos.length > MAX_TEXTBOOK_VIDEOS) return { error: `Не больше ${MAX_TEXTBOOK_VIDEOS} видео` };
  const ids = [...input.books.map((b) => b.file), ...input.tracks.map((t) => t.file), ...input.videos.map((v) => v.file)];
  if (new Set(ids).size !== ids.length) return { error: "Один и тот же файл добавлен дважды" };
  // The structure marks a video on its lesson by name (#382): two of one name — «clip.mp4» and «clip.mov» — could not be told apart.
  const videoNames = input.videos.map((v) => v.name);
  const twice = [...new Set(videoNames.filter((name, i) => videoNames.indexOf(name) !== i))];
  if (twice.length > 0) return { error: `Два видео с одним названием: ${twice.map((n) => `«${n}»`).join(", ")}. Переименуйте одно из них` };

  const created = await db.transaction(async (tx) => {
    const files = await tx
      .select({ id: blob.id, contentType: blob.contentType, size: blob.size, used: textbookFile.id })
      .from(blob)
      .leftJoin(textbookFile, eq(textbookFile.blobId, blob.id))
      .where(and(inArray(blob.id, ids), eq(blob.teacherId, teacherId)))
      .for("update", { of: blob });
    const byId = new Map(files.map((f) => [f.id, f]));
    const fits = (id: string, type: "pdf" | "audio" | "video") => {
      const file = byId.get(id);
      return file && !file.used && (type === "pdf" ? file.contentType === "application/pdf" : file.contentType.startsWith(`${type}/`));
    };
    if (!input.books.every((b) => fits(b.file, "pdf")) || !input.tracks.every((t) => fits(t.file, "audio")) || !input.videos.every((v) => fits(v.file, "video"))) {
      return { error: "Файл не найден: загрузите его ещё раз" };
    }
    const tracksSize = input.tracks.reduce((sum, t) => sum + Number(byId.get(t.file)!.size), 0);
    if (tracksSize > MAX_TRACKS_BYTES) return { error: "Треки вместе больше 500 МБ" };

    const [row] = await tx
      .insert(textbook)
      .values({ teacherId, title: input.title, level: input.level })
      .returning({ id: textbook.id });
    const books = await tx
      .insert(textbookFile)
      .values(
        input.books.map((b, position) => ({
          textbookId: row!.id,
          kind: b.kind,
          name: b.name,
          blobId: b.file,
          position,
          renderStatus: "queued",
          renderBoot: BOOT_ID,
        })),
      )
      .returning({ id: textbookFile.id });
    if (input.tracks.length > 0) {
      await tx
        .insert(textbookFile)
        .values(input.tracks.map((t, position) => ({ textbookId: row!.id, kind: "track", name: t.name, blobId: t.file, position })));
    }
    if (input.videos.length > 0) {
      await tx
        .insert(textbookFile)
        .values(input.videos.map((v, position) => ({ textbookId: row!.id, kind: "video", name: v.name, blobId: v.file, position })));
    }
    return { id: row!.id, books: books.map((b) => b.id) };
  });
  if ("error" in created) return created;
  for (const fileId of created.books) void renderBook(db, teacherId, fileId);
  return { id: created.id };
}

/** A transaction of `db`, for the reads a locking write repeats inside it. */
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** A book's PDF, uploaded first (`/api/files/textbooks`). */
type BookFile = { name: string; file: string };

/** Whether a file is this teacher's uploaded PDF, not yet in a set; locks it, so two sets cannot take it at once. */
async function isNewPdf(tx: Tx, teacherId: string, id: string): Promise<boolean> {
  const [file] = await tx
    .select({ contentType: blob.contentType, used: textbookFile.id })
    .from(blob)
    .leftJoin(textbookFile, eq(textbookFile.blobId, blob.id))
    .where(and(eq(blob.id, id), eq(blob.teacherId, teacherId)))
    .for("update", { of: blob });
  return file !== undefined && !file.used && file.contentType === "application/pdf";
}

const FILE_REFUSED = { error: "Файл не найден: загрузите его ещё раз" };

/** Puts a checked PDF into a set as its book, to be rendered. */
async function insertBook(tx: Tx, textbookId: string, kind: BookKind, input: BookFile): Promise<{ id: string }> {
  const [row] = await tx
    .insert(textbookFile)
    .values({
      textbookId,
      kind,
      name: input.name,
      blobId: input.file,
      position: BOOK_KINDS.indexOf(kind),
      renderStatus: "queued",
      renderBoot: BOOT_ID,
    })
    .returning({ id: textbookFile.id });
  return { id: row!.id };
}

/**
 * «Добавить» of a book (#414, any book #461): adds it to a set of this
 * teacher that has none of its kind, and starts its rendering. The set's
 * structure is not touched. Null when it is not this teacher's set;
 * otherwise its file, or a message the teacher reads.
 */
export async function addBook(
  db: Database,
  teacherId: string,
  textbookId: string,
  kind: BookKind,
  input: BookFile,
): Promise<{ id: string } | { error: string } | null> {
  const added = await db.transaction(async (tx): Promise<{ id: string } | { error: string } | null> => {
    // The set's row is locked first, so two additions at once cannot both find no such book.
    const [own] = await tx
      .select({ id: textbook.id })
      .from(textbook)
      .where(and(eq(textbook.id, textbookId), eq(textbook.teacherId, teacherId)))
      .for("update");
    if (!own) return null;
    const [present] = await tx
      .select({ id: textbookFile.id })
      .from(textbookFile)
      .where(and(eq(textbookFile.textbookId, textbookId), eq(textbookFile.kind, kind)));
    if (present) return { error: `${BOOK_LABELS[kind]} в учебнике уже есть` };
    if (!(await isNewPdf(tx, teacherId, input.file))) return FILE_REFUSED;
    return insertBook(tx, textbookId, kind, input);
  });
  if (added && "id" in added) void renderBook(db, teacherId, added.id);
  return added;
}

/**
 * Takes a book off its set (#417): its pages and its row. The file row is
 * locked first: a rendering still writing its pages waits, then finds the
 * book gone and fails, which leaves nothing behind. Its blobs are left to
 * the cleanup of unreferenced ones.
 */
export async function dropBook(tx: Tx, textbookId: string, kind: BookKind): Promise<boolean> {
  const [book] = await tx
    .select({ id: textbookFile.id })
    .from(textbookFile)
    .where(and(eq(textbookFile.textbookId, textbookId), eq(textbookFile.kind, kind)))
    .for("update");
  if (!book) return false;
  await tx.delete(textbookPage).where(eq(textbookPage.fileId, book.id));
  await tx.delete(textbookFile).where(eq(textbookFile.id, book.id));
  return true;
}

/**
 * «Заменить» (#417, any book #461): a new PDF, uploaded first, in the place
 * of the set's book, rendered after it. The structure is not touched: a range
 * past the new file's pages shows as a problem at its lesson
 * (`structureProblems`). The old file is served to nobody from then on. Null
 * when it is not this teacher's set; otherwise the new book's file, or a
 * message she reads.
 */
export async function replaceBook(
  db: Database,
  teacherId: string,
  textbookId: string,
  kind: BookKind,
  input: BookFile,
): Promise<{ id: string } | { error: string } | null> {
  const replaced = await db.transaction(async (tx): Promise<{ id: string } | { error: string } | null> => {
    const [own] = await tx
      .select({ id: textbook.id })
      .from(textbook)
      .where(and(eq(textbook.id, textbookId), eq(textbook.teacherId, teacherId)))
      .for("update");
    if (!own) return null;
    if (!(await isNewPdf(tx, teacherId, input.file))) return FILE_REFUSED;
    if (!(await dropBook(tx, textbookId, kind))) return { error: `${BOOK_LABELS[kind]} в учебнике нет: сначала добавьте` };
    return insertBook(tx, textbookId, kind, input);
  });
  if (replaced && "id" in replaced) void renderBook(db, teacherId, replaced.id);
  return replaced;
}

/**
 * «Убрать» (#417, any book #461): takes a book off the set, and its ranges
 * off the confirmed structure and the draft at once, the rest of them
 * unchanged (product owner, 2026-11-26). Refused, with the message why, for a
 * set's only book and the last one the student sees (`whyBookStays`, product
 * owner, 2026-12-22). False when it is not this teacher's set or it has no
 * such book.
 */
export async function removeBook(db: Database, teacherId: string, textbookId: string, kind: BookKind): Promise<boolean | { error: string }> {
  return db.transaction(async (tx) => {
    // Locked first, so two removals at once cannot each count the other's book as the one left.
    const [own] = await tx
      .select({ structure: textbook.structure, draft: textbook.structureDraft })
      .from(textbook)
      .where(and(eq(textbook.id, textbookId), eq(textbook.teacherId, teacherId)))
      .for("update");
    if (!own) return false;
    const books = await tx
      .select({ kind: textbookFile.kind })
      .from(textbookFile)
      .where(and(eq(textbookFile.textbookId, textbookId), inArray(textbookFile.kind, BOOK_KINDS)));
    if (!books.some((b) => b.kind === kind)) return false;
    const error = whyBookStays(books.map((b) => b.kind as BookKind), kind);
    if (error) return { error };
    await dropBook(tx, textbookId, kind);
    const strip = (s: unknown) => (s ? withoutBook(s as TextbookStructure, kind) : null);
    await tx.update(textbook).set({ structure: strip(own.structure), structureDraft: strip(own.draft) }).where(eq(textbook.id, textbookId));
    return true;
  });
}

type MediaKind = "track" | "video";

/** What a set may have of each: the tracks weigh together at most 500 MB, a video at most 200 MB, checked as it is uploaded. */
const MEDIA = {
  track: { type: "audio/", most: MAX_TRACKS, many: "треков", bytes: MAX_TRACKS_BYTES, without: withoutTrack },
  video: { type: "video/", most: MAX_TEXTBOOK_VIDEOS, many: "видео", bytes: Infinity, without: withoutVideo },
} as const;

/**
 * «Добавить треки» (#460) and «Добавить видео» (#462): one file, uploaded
 * first, added to a set of this teacher. The set's row is locked first, so two
 * additions at once cannot pass the limits together or add one name twice. A
 * name the set has is "present" and adds nothing; its uploaded file is left to
 * the cleanup. `full` says the refusal is a limit of the set: the next file
 * would meet it too (#472). Null when it is not this teacher's set.
 */
export async function addMedia(
  db: Database,
  teacherId: string,
  textbookId: string,
  kind: MediaKind,
  input: { name: string; file: string },
): Promise<"added" | "present" | { error: string; full: boolean } | null> {
  const { type, most, many, bytes } = MEDIA[kind];
  return db.transaction(async (tx) => {
    const [own] = await tx
      .select({ id: textbook.id })
      .from(textbook)
      .where(and(eq(textbook.id, textbookId), eq(textbook.teacherId, teacherId)))
      .for("update");
    if (!own) return null;
    const files = await tx
      .select({ name: textbookFile.name, position: textbookFile.position, size: blob.size })
      .from(textbookFile)
      .innerJoin(blob, eq(blob.id, textbookFile.blobId))
      .where(and(eq(textbookFile.textbookId, textbookId), eq(textbookFile.kind, kind)));
    if (files.some((f) => f.name === input.name)) return "present";
    if (files.length >= most) return { error: `Не больше ${most} ${many}`, full: true };
    const [file] = await tx
      .select({ contentType: blob.contentType, size: blob.size, used: textbookFile.id })
      .from(blob)
      .leftJoin(textbookFile, eq(textbookFile.blobId, blob.id))
      .where(and(eq(blob.id, input.file), eq(blob.teacherId, teacherId)))
      .for("update", { of: blob });
    if (!file || file.used || !file.contentType.startsWith(type)) return { error: "Файл не найден: загрузите его ещё раз", full: false };
    if (files.reduce((sum, f) => sum + Number(f.size), Number(file.size)) > bytes) return { error: "Треки вместе больше 500 МБ", full: true };
    const position = Math.max(-1, ...files.map((f) => f.position)) + 1;
    await tx.insert(textbookFile).values({ textbookId, kind, name: input.name, blobId: input.file, position });
    return "added";
  });
}

/** «Убрать» of a track (#460). False when it is not a track of this teacher's set. */
export async function removeTrack(db: Database, teacherId: string, textbookId: string, trackId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const own = await lockedSet(tx, teacherId, textbookId);
    return own ? dropMedia(tx, own, "track", trackId) : false;
  });
}

/** This teacher's set, its row locked until the transaction ends, or null. */
export async function lockedSet(tx: Tx, teacherId: string, textbookId: string) {
  const [own] = await tx
    .select({ id: textbook.id, structure: textbook.structure, draft: textbook.structureDraft })
    .from(textbook)
    .where(and(eq(textbook.id, textbookId), eq(textbook.teacherId, teacherId)))
    .for("update");
  return own ?? null;
}

/**
 * Takes a track or a video off a locked set, and off the lessons of the
 * confirmed structure and the draft at once, as a removed teacher's book is
 * (#417). The lessons keep the name while another file of the kind has it.
 * False when the set has no such file.
 */
export async function dropMedia(tx: Tx, own: { id: string; structure: unknown; draft: unknown }, kind: MediaKind, fileId: string): Promise<boolean> {
  const [removed] = await tx
    .delete(textbookFile)
    .where(and(eq(textbookFile.id, fileId), eq(textbookFile.textbookId, own.id), eq(textbookFile.kind, kind)))
    .returning({ name: textbookFile.name });
  if (!removed) return false;
  const [namesake] = await tx
    .select({ id: textbookFile.id })
    .from(textbookFile)
    .where(and(eq(textbookFile.textbookId, own.id), eq(textbookFile.kind, kind), eq(textbookFile.name, removed.name)))
    .limit(1);
  if (namesake) return true;
  const strip = (s: unknown) => (s ? MEDIA[kind].without(s as TextbookStructure, removed.name) : null);
  await tx.update(textbook).set({ structure: strip(own.structure), structureDraft: strip(own.draft) }).where(eq(textbook.id, own.id));
  return true;
}

/** This teacher's sets, newest first. */
export async function listTextbooks(db: Database, teacherId: string) {
  return db
    .select({ id: textbook.id, title: textbook.title, level: textbook.level })
    .from(textbook)
    .where(eq(textbook.teacherId, teacherId))
    .orderBy(desc(textbook.createdAt));
}

/** One set of this teacher with its books (status and pages), tracks and videos (#329), or null. */
export async function findTextbook(db: Database | Tx, teacherId: string, id: string) {
  const [row] = await db
    .select({ id: textbook.id, title: textbook.title, level: textbook.level })
    .from(textbook)
    .where(and(eq(textbook.id, id), eq(textbook.teacherId, teacherId)));
  if (!row) return null;
  const files = await db
    .select({
      id: textbookFile.id,
      kind: textbookFile.kind,
      name: textbookFile.name,
      pageCount: textbookFile.pageCount,
      renderStatus: textbookFile.renderStatus,
      renderBoot: textbookFile.renderBoot,
    })
    .from(textbookFile)
    .where(eq(textbookFile.textbookId, id))
    .orderBy(asc(textbookFile.kind), asc(textbookFile.position));
  return {
    ...row,
    books: files
      .filter((f) => (BOOK_KINDS as readonly string[]).includes(f.kind))
      // In the order of BOOK_KINDS: the teacher's book (#414) last, whenever it was added.
      .sort((a, b) => BOOK_KINDS.indexOf(a.kind as BookKind) - BOOK_KINDS.indexOf(b.kind as BookKind))
      .map((f) => {
        const status = statusOf(f);
        return { id: f.id, kind: f.kind as BookKind, name: f.name, status, pageCount: status === "done" ? (f.pageCount ?? 0) : 0 };
      }),
    // By name, «1-2» before «1-10»: tracks added later (#460) stand where they belong.
    tracks: files
      .filter((f) => f.kind === "track")
      .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))
      .map((f) => ({ id: f.id, name: f.name })),
    videos: files.filter((f) => f.kind === "video").map((f) => ({ id: f.id, name: f.name })),
  };
}

/** What a page of a rendered book is rendered at: enough for a page on a screen, about 0.3 GB a level (architecture, section 9). */
const RENDER_DPI = "110";

/**
 * Renders a book's pages and keeps them. It takes the book only when no
 * running process has it — a new one, a failed one, or one left "rendering"
 * by a process that stopped — so two renderings of one book never overlap.
 * Returns whether this call rendered it; a failure leaves "failed".
 */
export async function renderBook(db: Database, teacherId: string, fileId: string): Promise<boolean> {
  const blobId = await takeBook(db, teacherId, fileId);
  return blobId !== null && renderTaken(db, teacherId, fileId, blobId);
}

/** Takes a book for this process to render, as renderBook says; returns its PDF's file, or null when it is not to be taken. */
async function takeBook(db: Database, teacherId: string, fileId: string): Promise<string | null> {
  const [taken] = await db
    .update(textbookFile)
    .set({ renderStatus: "rendering", renderBoot: BOOT_ID })
    .where(
      and(
        eq(textbookFile.id, fileId),
        inArray(textbookFile.kind, BOOK_KINDS),
        inArray(
          textbookFile.textbookId,
          db.select({ id: textbook.id }).from(textbook).where(eq(textbook.teacherId, teacherId)),
        ),
        or(
          inArray(textbookFile.renderStatus, ["queued", "failed"]),
          and(eq(textbookFile.renderStatus, "rendering"), ne(textbookFile.renderBoot, BOOT_ID)),
        ),
      ),
    )
    .returning({ blobId: textbookFile.blobId });
  return taken?.blobId ?? null;
}

/** Renders a book this process has taken. */
async function renderTaken(db: Database, teacherId: string, fileId: string, blobId: string): Promise<boolean> {
  const dir = await mkdtemp(join(tmpdir(), "studysoft-book-"));
  try {
    const source = await openBlob(db, teacherId, blobId);
    if (!source) throw new Error("renderBook: the book's file is missing");
    const pdf = join(dir, "book.pdf");
    await pipeline(Readable.fromWeb(source.reader.stream() as never), createWriteStream(pdf));
    await run(process.env.PDFTOPPM ?? "pdftoppm", ["-r", RENDER_DPI, "-jpeg", "-jpegopt", "quality=80", pdf, join(dir, "page")], {
      timeout: 30 * 60_000,
    });
    // pdftoppm pads the numbers to the width of the last one: page-01.jpg … page-12.jpg.
    const pages = (await readdir(dir))
      .filter((name) => /^page-\d+\.jpg$/.test(name))
      .sort((a, b) => Number(a.slice(5, -4)) - Number(b.slice(5, -4)));
    if (pages.length === 0) throw new Error("renderBook: no pages");

    // A book tried again starts from no pages.
    await db.delete(textbookPage).where(eq(textbookPage.fileId, fileId));
    for (const [i, name] of pages.entries()) {
      const id = await saveBlob(db, teacherId, new Uint8Array(await readFile(join(dir, name))), "image/jpeg");
      await db.insert(textbookPage).values({ fileId, number: i + 1, blobId: id });
    }
    await db
      .update(textbookFile)
      .set({ renderStatus: "done", pageCount: pages.length })
      .where(and(eq(textbookFile.id, fileId), eq(textbookFile.renderBoot, BOOT_ID)));
    return true;
  } catch (error) {
    // Logs carry identifiers only.
    console.error(`textbook ${fileId}: rendering failed`, error instanceof Error ? error.message : "");
    await db
      .update(textbookFile)
      .set({ renderStatus: "failed" })
      .where(and(eq(textbookFile.id, fileId), eq(textbookFile.renderBoot, BOOT_ID)));
    return false;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * «Повторить»: takes a failed book — so it reads as rendering from now on —
 * and renders it in the background. Returns false when there is no such book
 * of this teacher, or it is not failed.
 */
export async function retryRender(db: Database, teacherId: string, fileId: string): Promise<boolean> {
  const [row] = await db
    .select({ renderStatus: textbookFile.renderStatus, renderBoot: textbookFile.renderBoot })
    .from(textbookFile)
    .innerJoin(textbook, eq(textbook.id, textbookFile.textbookId))
    .where(and(eq(textbookFile.id, fileId), eq(textbook.teacherId, teacherId), inArray(textbookFile.kind, BOOK_KINDS)));
  if (!row || statusOf(row) !== "failed") return false;
  const blobId = await takeBook(db, teacherId, fileId);
  if (blobId === null) return false;
  void renderTaken(db, teacherId, fileId, blobId);
  return true;
}

/**
 * The stored file behind a textbook address of this teacher: a book or a
 * track itself, or with `page` one rendered page of a book. Null for anything
 * else, which the caller answers with the same 404.
 */
export async function textbookBlob(db: Database, teacherId: string, fileId: string, page: number | null): Promise<string | null> {
  if (page === null) {
    const [row] = await db
      .select({ blobId: textbookFile.blobId })
      .from(textbookFile)
      .innerJoin(textbook, eq(textbook.id, textbookFile.textbookId))
      .where(and(eq(textbookFile.id, fileId), eq(textbook.teacherId, teacherId)));
    return row?.blobId ?? null;
  }
  const [row] = await db
    .select({ blobId: textbookPage.blobId })
    .from(textbookPage)
    .innerJoin(textbookFile, eq(textbookFile.id, textbookPage.fileId))
    .innerJoin(textbook, eq(textbook.id, textbookFile.textbookId))
    .where(and(eq(textbookPage.fileId, fileId), eq(textbookPage.number, page), eq(textbook.teacherId, teacherId)));
  return row?.blobId ?? null;
}

/** The most pages one read of a book's text layer returns (#150): a lesson or two at a time. */
export const MAX_TEXT_PAGES = 20;

/**
 * The text layer of a book's pages `from`–`to` (#150), page by page, as
 * poppler's pdftotext reads it with the layout kept; for the assistant to
 * mark the book out. Null when it is not this teacher's book.
 */
export async function bookText(
  db: Database,
  teacherId: string,
  fileId: string,
  from: number,
  to: number,
): Promise<{ page: number; text: string }[] | null> {
  const blobId = await textbookBlob(db, teacherId, fileId, null);
  const source = blobId ? await openBlob(db, teacherId, blobId) : null;
  if (!source || source.contentType !== "application/pdf") {
    await source?.reader.close();
    return null;
  }
  const dir = await mkdtemp(join(tmpdir(), "studysoft-text-"));
  try {
    const pdf = join(dir, "book.pdf");
    await pipeline(Readable.fromWeb(source.reader.stream() as never), createWriteStream(pdf));
    const pages: { page: number; text: string }[] = [];
    for (let page = from; page <= to; page++) {
      const { stdout } = await run(process.env.PDFTOTEXT ?? "pdftotext", ["-layout", "-f", String(page), "-l", String(page), pdf, "-"], {
        maxBuffer: 4 * 1024 * 1024,
      }).catch(() => ({ stdout: "" }));
      pages.push({ page, text: stdout.replace(/\f/g, "").trimEnd() });
    }
    return pages;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
