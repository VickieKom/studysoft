// The landing page at the root (#435). One per platform: its owner is the
// teacher whose email the deployment names in LANDING_TEACHER_EMAIL; nobody
// else has one. She edits a draft; «Опубликовать» copies it to the published
// version `/` shows to anyone, «Снять с публикации» clears that. Photos come
// in as data URLs, are kept in the blob store and referred to as
// "blob:<id>"; outside this module they are addresses under
// /api/files/landing/. A published photo is served to anyone, a draft one
// only to the owner (architecture 8.1).
import { eq } from "drizzle-orm";
import { imageDataUrl } from "../../domain/homework-format";
import { EMPTY_LANDING, LANDING_PHOTOS, type LandingContent, MAX_LANDING_PHOTO_BYTES, publishProblem } from "../../domain/landing";
import { teacherIdFromHeaders } from "../access/auth";
import { readBlob, saveBlob } from "../blob/store";
import { looksLike } from "../homework/images";
import { type Database, db } from "../db/client";
import { landing, teacher } from "../db/schema";
import { env } from "../env";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PHOTO_PATH = "/api/files/landing/";
const PHOTO_URL = /^\/api\/files\/landing\/([0-9a-f-]{36})$/;

/** The address a stored photo is served at. */
const photoUrl = (ref: string | null) => (ref?.startsWith("blob:") ? `${PHOTO_PATH}${ref.slice(5)}` : null);

/** The content as the screens get it: photos as addresses. */
function forScreens(content: LandingContent): LandingContent {
  return {
    ...content,
    first: { ...content.first, photo: photoUrl(content.first.photo) },
    about: { ...content.about, photo: photoUrl(content.about.photo) },
  };
}

/** The teacher the deployment names as the landing's owner, or null when it names none or nobody has that email. */
export async function landingOwner(database: Database): Promise<string | null> {
  const email = env().LANDING_TEACHER_EMAIL;
  if (!email) return null;
  const [row] = await database.select({ id: teacher.id }).from(teacher).where(eq(teacher.email, email.toLowerCase()));
  return row?.id ?? null;
}

export async function isLandingOwner(database: Database, teacherId: string): Promise<boolean> {
  return (await landingOwner(database)) === teacherId;
}

export interface LandingDraft {
  content: LandingContent;
  published: boolean;
  /** The draft differs from what `/` shows. */
  unpublishedChanges: boolean;
}

/** The owner's draft and whether it is published; an empty one before the first save. */
export async function landingDraft(database: Database, teacherId: string): Promise<LandingDraft> {
  const [row] = await database.select({ draft: landing.draft, published: landing.published }).from(landing).where(eq(landing.teacherId, teacherId));
  if (!row) return { content: EMPTY_LANDING, published: false, unpublishedChanges: false };
  return {
    content: forScreens(row.draft as LandingContent),
    published: row.published !== null,
    unpublishedChanges: row.published !== null && JSON.stringify(row.published) !== JSON.stringify(row.draft),
  };
}

export type SaveResult = { ok: true } | { ok: false; error: string };

/**
 * Saves the draft. A photo is a data URL (a new one, stored now), the address
 * of a photo this landing already has (kept), or null (none).
 */
export async function saveLandingDraft(database: Database, teacherId: string, content: LandingContent): Promise<SaveResult> {
  const [row] = await database.select({ draft: landing.draft, published: landing.published }).from(landing).where(eq(landing.teacherId, teacherId));
  const known = new Set(
    [row?.draft, row?.published].flatMap((version) =>
      version ? LANDING_PHOTOS.map((photo) => (version as LandingContent)[photo].photo).filter((ref): ref is string => ref !== null) : [],
    ),
  );
  const refs: Record<string, string | null> = {};
  for (const photo of LANDING_PHOTOS) {
    const value = content[photo].photo;
    if (value === null) {
      refs[photo] = null;
      continue;
    }
    const kept = PHOTO_URL.exec(value);
    if (kept) {
      const ref = `blob:${kept[1]}`;
      if (!known.has(ref)) return { ok: false, error: "Фото не найдено: загрузите его снова" };
      refs[photo] = ref;
      continue;
    }
    const data = imageDataUrl(value);
    if (!data) return { ok: false, error: "Фото — картинка JPEG, PNG или WebP" };
    if (data.bytes > MAX_LANDING_PHOTO_BYTES) return { ok: false, error: "Фото больше 5 МБ" };
    const bytes = new Uint8Array(Buffer.from(data.base64, "base64"));
    if (!looksLike(data.type, bytes)) return { ok: false, error: "Фото — картинка JPEG, PNG или WebP" };
    refs[photo] = `blob:${await saveBlob(database, teacherId, bytes, data.type)}`;
  }
  const draft: LandingContent = {
    ...content,
    first: { ...content.first, photo: refs.first ?? null },
    about: { ...content.about, photo: refs.about ?? null },
  };
  await database
    .insert(landing)
    .values({ teacherId, draft })
    .onConflictDoUpdate({ target: landing.teacherId, set: { draft, updatedAt: new Date() } });
  return { ok: true };
}

/**
 * «Опубликовать»: the draft becomes what `/` shows. The row is locked, so
 * the draft checked is the draft published even if a save comes at the same
 * moment.
 */
export async function publishLanding(database: Database, teacherId: string): Promise<SaveResult> {
  return database.transaction(async (tx) => {
    const [row] = await tx.select({ draft: landing.draft }).from(landing).where(eq(landing.teacherId, teacherId)).for("update");
    const problem = publishProblem((row?.draft as LandingContent | undefined) ?? EMPTY_LANDING);
    if (!row || problem) return { ok: false as const, error: problem ?? "Нечего публиковать" };
    await tx.update(landing).set({ published: row.draft, publishedAt: new Date(), updatedAt: new Date() }).where(eq(landing.teacherId, teacherId));
    return { ok: true as const };
  });
}

/** «Снять с публикации»: `/` leads to the workspace again; the draft stays. */
export async function unpublishLanding(database: Database, teacherId: string): Promise<void> {
  await database.update(landing).set({ published: null, publishedAt: null, updatedAt: new Date() }).where(eq(landing.teacherId, teacherId));
}

/** What `/` shows: the owner's published landing, or null. */
export async function publishedLanding(database: Database): Promise<LandingContent | null> {
  const owner = await landingOwner(database);
  if (!owner) return null;
  const [row] = await database.select({ published: landing.published }).from(landing).where(eq(landing.teacherId, owner));
  return row?.published ? forScreens(row.published as LandingContent) : null;
}

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * Serves a photo of the landing: one of the published version to anyone,
 * one of the draft only to the owner. Anything else is the same 404.
 */
export async function handleLandingPhotoRequest(request: Request, id: string): Promise<Response> {
  if (!UUID.test(id)) return notFound();
  const database = db();
  const owner = await landingOwner(database);
  if (!owner) return notFound();
  const [row] = await database.select({ draft: landing.draft, published: landing.published }).from(landing).where(eq(landing.teacherId, owner));
  if (!row) return notFound();
  const ref = `blob:${id}`;
  const has = (version: unknown) => version !== null && LANDING_PHOTOS.some((photo) => (version as LandingContent)[photo].photo === ref);
  const isPublic = has(row.published);
  if (!isPublic && !(has(row.draft) && (await teacherIdFromHeaders(request.headers)) === owner)) return notFound();
  const file = await readBlob(database, owner, id);
  if (!file) return notFound();
  const caching = { ETag: `"${ref}"`, "Cache-Control": isPublic ? "public, max-age=86400" : "private, no-cache" };
  if (request.headers.get("If-None-Match") === caching.ETag) return new Response(null, { status: 304, headers: caching });
  return new Response(Buffer.from(file.bytes), {
    headers: {
      ...caching,
      "Content-Type": file.contentType,
      "Content-Length": String(file.bytes.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  });
}
