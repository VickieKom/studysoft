import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LINK_SESSION_COOKIES } from "../../access/links";
import { removeUnreferencedBlobs } from "../../blob/store";
import { closeDb, db } from "../../db/client";
import { blob, textbook, textbookFile, textbookPage } from "../../db/schema";
import { env } from "../../env";
import { dropBook, renderBook } from "../../library/textbooks";
import { mp3, pdf } from "../../testing/files";
import { seedTeachers, signedInHeaders } from "../../testing/requests";
import { createServerCaller, handleRouterRequest, handleTextbookFileRequest, handleTextbookUpload } from "../index";

// Textbook sets (#156): files uploaded first, then the set; the books'
// pages rendered in the background with pdftoppm; everything served to its
// teacher only. The PDF and the tracks are synthetic (testing/files.ts).

const [teacherA, teacherB] = seedTeachers as [(typeof seedTeachers)[number], (typeof seedTeachers)[number]];
let teacherHeaders: Headers;
let otherHeaders: Headers;
let teacher: ReturnType<typeof createServerCaller>;
let teacherId: string;
const json = (value: unknown) => JSON.stringify(value);
const MISSING = "00000000-0000-4000-8000-000000000000";

async function upload(headers: Headers, kind: string, bytes: Buffer, extra: Record<string, string> = {}) {
  const response = await handleTextbookUpload(
    new Request(`${env().APP_URL}/api/files/textbooks?kind=${kind}`, { method: "PUT", headers: new Headers([...headers, ...Object.entries(extra)]), body: new Uint8Array(bytes) }),
  );
  return { status: response.status, body: (await response.json().catch(() => null)) as { file?: string; error?: string } | null };
}

async function fetchFile(headers: Headers, fileId: string, page: string | null, range?: string) {
  const path = page === null ? fileId : `${fileId}/pages/${page}`;
  const request = new Request(`${env().APP_URL}/api/files/textbooks/${path}`, {
    headers: range ? new Headers([...headers, ["Range", range]]) : headers,
  });
  const response = await handleTextbookFileRequest(request, fileId, page);
  return { status: response.status, type: response.headers.get("Content-Type"), body: Buffer.from(await response.arrayBuffer()) };
}

/** Uploads a three-page book and two tracks and saves the set; returns its id. */
async function newTextbook(title: string) {
  const book = (await upload(teacherHeaders, "book", pdf(3))).body!.file!;
  const tracks = [(await upload(teacherHeaders, "track", mp3())).body!.file!, (await upload(teacherHeaders, "track", mp3())).body!.file!];
  const { id } = await teacher.teacher.textbooks.create({
    title,
    level: "A2",
    books: [{ kind: "students_book", name: "book.pdf", file: book }],
    tracks: tracks.map((file, i) => ({ name: `1-0${i + 1}`, file })),
  });
  return id;
}

/** Waits until the set's books are rendered or failed. */
async function rendered(id: string) {
  for (let i = 0; i < 100; i++) {
    const found = await teacher.teacher.textbooks.get({ id });
    if (found.books.every((b) => b.status !== "rendering")) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("still rendering");
}

async function studentHeaders() {
  const { id: studentId } = await teacher.teacher.students.create({ firstName: "Без учебника", lastName: "", level: "A2", timeZone: "Europe/Moscow" });
  const token = (await teacher.teacher.links.student({ studentId })).url.split("#")[1]!;
  const response = await handleRouterRequest(
    new Request(`${env().APP_URL}/api/trpc/links.exchange`, { method: "POST", headers: { "Content-Type": "application/json" }, body: json({ token }) }),
  );
  return new Headers({ cookie: response.headers.getSetCookie().find((c) => c.startsWith(`${LINK_SESSION_COOKIES.student}=`))!.split(";")[0]! });
}

beforeAll(async () => {
  teacherHeaders = await signedInHeaders(teacherA);
  otherHeaders = await signedInHeaders(teacherB);
  teacher = createServerCaller(teacherHeaders);
  teacherId = (await teacher.teacher.session.me()).id;
});

afterAll(closeDb);

describe("textbook sets", () => {
  it("render a book's pages and serve the pages and tracks to their teacher, in ranges", async () => {
    const id = await newTextbook("Rendered set");
    const found = await rendered(id);
    expect(found).toMatchObject({ title: "Rendered set", level: "A2", books: [{ kind: "students_book", status: "done", pageCount: 3 }] });
    expect(found.tracks.map((t) => t.name)).toEqual(["1-01", "1-02"]);
    expect(await teacher.teacher.textbooks.list()).toEqual(expect.arrayContaining([{ id, title: "Rendered set", level: "A2" }]));

    const [book] = found.books;
    const page = await fetchFile(teacherHeaders, book!.id, "2");
    expect(page.status).toBe(200);
    expect(page.type).toBe("image/jpeg");
    expect([...page.body.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect((await fetchFile(teacherHeaders, book!.id, "4")).status).toBe(404);
    expect(await fetchFile(teacherHeaders, found.tracks[0]!.id, null)).toMatchObject({ status: 200, type: "audio/mpeg", body: mp3() });
    expect(await fetchFile(teacherHeaders, found.tracks[0]!.id, null, "bytes=0-3")).toMatchObject({ status: 206, body: mp3().subarray(0, 4) });
  });

  it("are the teacher's only: a student, another teacher and no session get the same 404 as for a missing one", async () => {
    const id = await newTextbook("Private set");
    const { books, tracks } = await rendered(id);
    const student = await studentHeaders();
    for (const headers of [student, otherHeaders, new Headers()]) {
      for (const [fileId, page] of [
        [books[0]!.id, "1"],
        [tracks[0]!.id, null],
      ] as const) {
        const missing = await fetchFile(headers, MISSING, page);
        expect(missing.status).toBe(404);
        expect(await fetchFile(headers, fileId, page)).toEqual(missing);
      }
    }
    await expect(createServerCaller(otherHeaders).teacher.textbooks.get({ id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createServerCaller(otherHeaders).teacher.textbooks.render({ fileId: books[0]!.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuse a file that is not a PDF, a book over 300 MB, tracks over 500 MB and another teacher's file, and save nothing", async () => {
    const before = (await teacher.teacher.textbooks.list()).length;
    expect(await upload(teacherHeaders, "book", Buffer.from("not a PDF at all"))).toMatchObject({ status: 415, body: { error: expect.stringContaining("PDF") } });
    expect((await upload(teacherHeaders, "book", mp3())).status).toBe(415);
    expect((await upload(teacherHeaders, "track", pdf(1))).status).toBe(415);
    expect((await upload(teacherHeaders, "book", pdf(1), { "Content-Length": String(300 * 1024 * 1024 + 1) })).status).toBe(413);
    expect((await upload(new Headers(), "book", pdf(1))).status).toBe(404);

    const book = (await upload(teacherHeaders, "book", pdf(1))).body!.file!;
    const track = (await upload(teacherHeaders, "track", mp3())).body!.file!;
    const books = [{ kind: "students_book" as const, name: "book.pdf", file: book }];
    // A track as a book, another teacher's book, and tracks over 500 MB together.
    await expect(
      teacher.teacher.textbooks.create({ title: "x", level: "A2", books: [{ kind: "students_book", name: "t", file: track }], tracks: [] }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(createServerCaller(otherHeaders).teacher.textbooks.create({ title: "x", level: "A2", books, tracks: [] })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await db().update(blob).set({ size: 500 * 1024 * 1024 + 1 }).where(eq(blob.id, track));
    await expect(teacher.teacher.textbooks.create({ title: "x", level: "A2", books, tracks: [{ name: "t", file: track }] })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Треки вместе больше 500 МБ",
    });
    expect((await teacher.teacher.textbooks.list()).length).toBe(before);
  });

  it("read as failed when the process rendering them stopped, and render again once with «Повторить»", async () => {
    const id = await newTextbook("Interrupted set");
    const { books } = await rendered(id);
    const fileId = books[0]!.id;
    // A process that has since stopped left it rendering.
    await db().update(textbookFile).set({ renderStatus: "rendering", renderBoot: "a stopped process" }).where(eq(textbookFile.id, fileId));
    expect((await teacher.teacher.textbooks.get({ id })).books[0]).toMatchObject({ status: "failed", pageCount: 0 });

    // Two tries at once: only one renders.
    const tries = await Promise.all([renderBook(db(), teacherId, fileId), renderBook(db(), teacherId, fileId)]);
    expect(tries.filter(Boolean)).toHaveLength(1);
    expect((await teacher.teacher.textbooks.get({ id })).books[0]).toMatchObject({ status: "done", pageCount: 3 });
    expect(await db().select().from(textbookPage).where(eq(textbookPage.fileId, fileId))).toHaveLength(3);

    // A done book is not rendered again.
    await expect(teacher.teacher.textbooks.render({ fileId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    // A failed one is, through the procedure.
    await db().update(textbookFile).set({ renderStatus: "failed" }).where(eq(textbookFile.id, fileId));
    await teacher.teacher.textbooks.render({ fileId });
    expect((await rendered(id)).books[0]).toMatchObject({ status: "done", pageCount: 3 });
  });

  it("take a teacher's book when created, after the other books, and serve it to their teacher only (#414)", async () => {
    const files = [(await upload(teacherHeaders, "book", pdf(3))).body!.file!, (await upload(teacherHeaders, "book", pdf(2))).body!.file!];
    const { id } = await teacher.teacher.textbooks.create({
      title: "Set with a teacher's book",
      level: "A2",
      books: [
        { kind: "teachers_book", name: "teachers-book.pdf", file: files[1]! },
        { kind: "students_book", name: "book.pdf", file: files[0]! },
      ],
      tracks: [],
    });
    const found = await rendered(id);
    expect(found.books.map((b) => [b.kind, b.status, b.pageCount])).toEqual([
      ["students_book", "done", 3],
      ["teachers_book", "done", 2],
    ]);
    const teachersBook = found.books[1]!.id;
    expect((await fetchFile(teacherHeaders, teachersBook, "2")).status).toBe(200);
    const student = await studentHeaders();
    for (const headers of [student, otherHeaders]) {
      for (const page of ["1", null]) expect(await fetchFile(headers, teachersBook, page)).toEqual(await fetchFile(headers, MISSING, page));
    }
  });

  it("add a teacher's book to a set without one, keep its structure, and refuse a second one or another teacher's set (#414)", async () => {
    const id = await newTextbook("Teacher's book later");
    await rendered(id);
    const { revision } = await teacher.teacher.textbooks.structure({ id });
    const structure = { units: [{ title: "Unit 1", lessons: [{ title: "1.1", pages: { students_book: { from: 2, to: 3 } }, tracks: ["1-01"], words: [] }] }] };
    await teacher.teacher.textbooks.saveStructure({ id, structure, revision, confirm: true });
    const before = await teacher.teacher.textbooks.structure({ id });

    const file = (await upload(teacherHeaders, "book", pdf(2))).body!.file!;
    // Another teacher's call is answered as for a missing set, and adds nothing.
    await expect(createServerCaller(otherHeaders).teacher.textbooks.addBook({ textbookId: id, kind: "teachers_book", name: "tb.pdf", file })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const track = (await upload(teacherHeaders, "track", mp3())).body!.file!;
    await expect(teacher.teacher.textbooks.addBook({ textbookId: id, kind: "teachers_book", name: "tb.mp3", file: track })).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await teacher.teacher.textbooks.addBook({ textbookId: id, kind: "teachers_book", name: "tb.pdf", file });
    const found = await rendered(id);
    expect(found.books.map((b) => [b.kind, b.status, b.pageCount])).toEqual([
      ["students_book", "done", 3],
      ["teachers_book", "done", 2],
    ]);
    const after = await teacher.teacher.textbooks.structure({ id });
    expect(after.structure).toEqual(before.structure);
    expect(after.structureRevision).toBe(before.structureRevision);

    const second = (await upload(teacherHeaders, "book", pdf(2))).body!.file!;
    await expect(teacher.teacher.textbooks.addBook({ textbookId: id, kind: "teachers_book", name: "tb2.pdf", file: second })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Teacher's Book в учебнике уже есть",
    });
    // The file already in the set cannot be added again either.
    const other = await newTextbook("Another set");
    await expect(teacher.teacher.textbooks.addBook({ textbookId: other, kind: "teachers_book", name: "tb.pdf", file })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("make a second addition of a teacher's book wait for one holding the set, then refuse it (#414)", async () => {
    const id = await newTextbook("Two additions at once");
    const first = (await upload(teacherHeaders, "book", pdf(2))).body!.file!;
    const second = (await upload(teacherHeaders, "book", pdf(2))).body!.file!;

    // Another addition holds the set's row and has found no teacher's book yet.
    let locked!: () => void;
    let release!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    const holding = db().transaction(async (tx) => {
      await tx.select({ id: textbook.id }).from(textbook).where(eq(textbook.id, id)).for("update");
      locked();
      await released;
      await tx.insert(textbookFile).values({ textbookId: id, kind: "teachers_book", name: "first.pdf", blobId: first, position: 0, renderStatus: "queued" });
    });
    await isLocked;
    const adding = teacher.teacher.textbooks.addBook({ textbookId: id, kind: "teachers_book", name: "second.pdf", file: second }).catch((e: unknown) => e);
    expect(await Promise.race([adding, new Promise((resolve) => setTimeout(() => resolve("waiting"), 300))])).toBe("waiting");
    release();
    await holding;
    expect(await adding).toMatchObject({ code: "BAD_REQUEST", message: "Teacher's Book в учебнике уже есть" });
    const teachersBooks = await db()
      .select({ name: textbookFile.name })
      .from(textbookFile)
      .where(and(eq(textbookFile.textbookId, id), eq(textbookFile.kind, "teachers_book")));
    expect(teachersBooks).toEqual([{ name: "first.pdf" }]);
  });

  it("replace the teacher's book: the old one is served to nobody, the structure kept, what no longer fits shown as problems (#417)", async () => {
    const files = [(await upload(teacherHeaders, "book", pdf(3))).body!.file!, (await upload(teacherHeaders, "book", pdf(3))).body!.file!];
    const { id } = await teacher.teacher.textbooks.create({
      title: "Replaced teacher's book",
      level: "A2",
      books: [
        { kind: "students_book", name: "book.pdf", file: files[0]! },
        { kind: "teachers_book", name: "teachers-book.pdf", file: files[1]! },
      ],
      tracks: [],
    });
    const before = await rendered(id);
    const oldBook = before.books.find((b) => b.kind === "teachers_book")!.id;
    const { revision } = await teacher.teacher.textbooks.structure({ id });
    const structure = {
      units: [
        {
          title: "Unit 1",
          lessons: [
            { title: "1.1", pages: { students_book: { from: 1, to: 1 }, teachers_book: { from: 2, to: 3 } }, tracks: [], words: [] },
            { title: "1.2", pages: { students_book: { from: 2, to: 2 }, teachers_book: { from: 1, to: 1 } }, tracks: [], words: [] },
          ],
        },
      ],
    };
    await teacher.teacher.textbooks.saveStructure({ id, structure, revision, confirm: true });
    expect((await teacher.teacher.textbooks.structure({ id })).problems).toEqual([]);

    const shorter = (await upload(teacherHeaders, "book", pdf(2))).body!.file!;
    await expect(createServerCaller(otherHeaders).teacher.textbooks.replaceBook({ textbookId: id, kind: "teachers_book", name: "x.pdf", file: shorter })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await teacher.teacher.textbooks.replaceBook({ textbookId: id, kind: "teachers_book", name: "teachers-book-2.pdf", file: shorter });
    const after = await rendered(id);
    expect(after.books.map((b) => [b.kind, b.pageCount])).toEqual([
      ["students_book", 3],
      ["teachers_book", 2],
    ]);
    expect((await fetchFile(teacherHeaders, oldBook, "1")).status).toBe(404);
    expect((await fetchFile(teacherHeaders, oldBook, null)).status).toBe(404);
    const view = await teacher.teacher.textbooks.structure({ id });
    expect(view.structure!.units[0]!.lessons[0]!.pages.teachers_book).toEqual({ from: 2, to: 3 });
    expect(view.problems).toEqual(["юнит 1, урок 1: в Teacher's Book 2 страниц, а урок доходит до 3"]);

    // A set without a teacher's book has none to replace.
    const plain = await newTextbook("Nothing to replace");
    const another = (await upload(teacherHeaders, "book", pdf(2))).body!.file!;
    await expect(teacher.teacher.textbooks.replaceBook({ textbookId: plain, kind: "teachers_book", name: "x.pdf", file: another })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("remove the teacher's book with its ranges from the confirmed structure and the draft, the rest unchanged (#417)", async () => {
    const files = [(await upload(teacherHeaders, "book", pdf(3))).body!.file!, (await upload(teacherHeaders, "book", pdf(3))).body!.file!];
    const { id } = await teacher.teacher.textbooks.create({
      title: "Removed teacher's book",
      level: "A2",
      books: [
        { kind: "students_book", name: "book.pdf", file: files[0]! },
        { kind: "teachers_book", name: "teachers-book.pdf", file: files[1]! },
      ],
      tracks: [],
    });
    const found = await rendered(id);
    const teachersBook = found.books.find((b) => b.kind === "teachers_book")!.id;
    const lesson = (title: string) => ({ title, pages: { students_book: { from: 1, to: 2 }, teachers_book: { from: 1, to: 1 } }, tracks: [], words: ["kite"] });
    const { revision } = await teacher.teacher.textbooks.structure({ id });
    await teacher.teacher.textbooks.saveStructure({ id, structure: { units: [{ title: "Unit 1", lessons: [lesson("1.1")] }] }, revision, confirm: true });
    const confirmed = await teacher.teacher.textbooks.structure({ id });
    await teacher.teacher.textbooks.saveStructure({
      id,
      structure: { units: [{ title: "Unit 1", lessons: [{ ...lesson("1.1"), id: confirmed.structure!.units[0]!.lessons[0]!.id }, lesson("1.2")] }] },
      revision: confirmed.revision,
      confirm: false,
    });

    await expect(createServerCaller(otherHeaders).teacher.textbooks.removeBook({ textbookId: id, kind: "teachers_book" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await teacher.teacher.textbooks.removeBook({ textbookId: id, kind: "teachers_book" });
    expect((await teacher.teacher.textbooks.get({ id })).books.map((b) => b.kind)).toEqual(["students_book"]);
    expect((await fetchFile(teacherHeaders, teachersBook, "1")).status).toBe(404);
    const view = await teacher.teacher.textbooks.structure({ id });
    const kept = view.structure!.units[0]!.lessons[0]!;
    expect(kept).toEqual({ ...lesson("1.1"), id: confirmed.structure!.units[0]!.lessons[0]!.id, pages: { students_book: { from: 1, to: 2 } } });
    expect(view.draft!.units[0]!.lessons.map((l) => l.pages)).toEqual([{ students_book: { from: 1, to: 2 } }, { students_book: { from: 1, to: 2 } }]);
    expect(view.problems).toEqual([]);
    // Nothing to remove the second time.
    await expect(teacher.teacher.textbooks.removeBook({ textbookId: id, kind: "teachers_book" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("make a structure save wait for «Убрать» holding the set, then check it against the books left (#417)", async () => {
    const files = [(await upload(teacherHeaders, "book", pdf(3))).body!.file!, (await upload(teacherHeaders, "book", pdf(3))).body!.file!];
    const { id } = await teacher.teacher.textbooks.create({
      title: "Saved while removed",
      level: "A2",
      books: [
        { kind: "students_book", name: "book.pdf", file: files[0]! },
        { kind: "teachers_book", name: "teachers-book.pdf", file: files[1]! },
      ],
      tracks: [],
    });
    await rendered(id);
    // No draft is kept, so the removal leaves the revision the form loaded as it was.
    const { revision } = await teacher.teacher.textbooks.structure({ id });
    const structure = {
      units: [{ title: "Unit 1", lessons: [{ title: "1.1", pages: { students_book: { from: 1, to: 1 }, teachers_book: { from: 2, to: 3 } }, tracks: [], words: [] }] }],
    };

    // «Убрать» holds the set's row and has taken the teacher's book off.
    let locked!: () => void;
    let release!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    const removing = db().transaction(async (tx) => {
      await tx.select({ id: textbook.id }).from(textbook).where(eq(textbook.id, id)).for("update");
      await dropBook(tx, id, "teachers_book");
      locked();
      await released;
    });
    await isLocked;
    const saving = teacher.teacher.textbooks.saveStructure({ id, structure, revision, confirm: true }).catch((e: unknown) => e);
    expect(await Promise.race([saving, new Promise((resolve) => setTimeout(() => resolve("waiting"), 300))])).toBe("waiting");
    release();
    await removing;
    expect(await saving).toMatchObject({ code: "BAD_REQUEST" });
    const [row] = await db().select({ structure: textbook.structure }).from(textbook).where(eq(textbook.id, id));
    expect(row!.structure).toBeNull();
  });

  it("make a page the rendering still writes wait for the removal of its book, then fail and leave no page (#417)", async () => {
    const files = [(await upload(teacherHeaders, "book", pdf(3))).body!.file!, (await upload(teacherHeaders, "book", pdf(2))).body!.file!];
    const { id } = await teacher.teacher.textbooks.create({
      title: "Removed while rendering",
      level: "A2",
      books: [
        { kind: "students_book", name: "book.pdf", file: files[0]! },
        { kind: "teachers_book", name: "teachers-book.pdf", file: files[1]! },
      ],
      tracks: [],
    });
    const book = (await rendered(id)).books.find((b) => b.kind === "teachers_book")!.id;

    let locked!: () => void;
    let release!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    const removing = db().transaction(async (tx) => {
      expect(await dropBook(tx, id, "teachers_book")).toBe(true);
      locked();
      await released;
    });
    await isLocked;
    // What renderBook writes for each page, a page past the ones it has.
    const writing = db()
      .insert(textbookPage)
      .values({ fileId: book, number: 99, blobId: files[1]! })
      .then(() => "written", () => "failed");
    expect(await Promise.race([writing, new Promise((resolve) => setTimeout(() => resolve("waiting"), 300))])).toBe("waiting");
    release();
    await removing;
    expect(await writing).toBe("failed");
    expect(await db().select().from(textbookPage).where(eq(textbookPage.fileId, book))).toEqual([]);
  });

  const lessonWith = (title: string, tracks: string[]) => ({ title, pages: { students_book: { from: 1, to: 1 } }, tracks, words: ["kite"] });
  const newTrack = async (headers = teacherHeaders) => (await upload(headers, "track", mp3())).body!.file!;
  const trackNames = async (id: string) => (await teacher.teacher.textbooks.get({ id })).tracks.map((t) => t.name);

  it("take tracks added later, in order by name; a name they have adds nothing; only audio of this teacher, once (#460)", async () => {
    const id = await newTextbook("Tracks later");
    const add = (name: string, file: string) => teacher.teacher.textbooks.addTrack({ textbookId: id, name, file });
    expect(await add("1-10", await newTrack())).toEqual({ added: true });
    const file = await newTrack();
    expect(await add("1-03", file)).toEqual({ added: true });
    expect(await add("1-01", await newTrack())).toEqual({ added: false });
    expect(await trackNames(id)).toEqual(["1-01", "1-02", "1-03", "1-10"]);

    await expect(add("1-04", file)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(add("1-04", (await upload(teacherHeaders, "book", pdf(1))).body!.file!)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(add("1-04", await newTrack(otherHeaders))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const other = createServerCaller(otherHeaders).teacher.textbooks;
    await expect(other.addTrack({ textbookId: id, name: "1-04", file: await newTrack(otherHeaders) })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const [track] = (await teacher.teacher.textbooks.get({ id })).tracks;
    await expect(other.removeTrack({ textbookId: id, trackId: track!.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await trackNames(id)).toEqual(["1-01", "1-02", "1-03", "1-10"]);
  });

  it("refuse a track past 300 or past 500 MB together (#460)", async () => {
    const id = await newTextbook("Track limits");
    const file = await newTrack();
    const [first] = await db().select({ blobId: textbookFile.blobId }).from(textbookFile).where(and(eq(textbookFile.textbookId, id), eq(textbookFile.name, "1-01")));
    const [{ size }] = (await db().select({ size: blob.size }).from(blob).where(eq(blob.id, first!.blobId))) as [{ size: number }];
    await db().update(blob).set({ size: 500 * 1024 * 1024 }).where(eq(blob.id, first!.blobId));
    await expect(teacher.teacher.textbooks.addTrack({ textbookId: id, name: "big", file })).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE", message: "Треки вместе больше 500 МБ" });
    await db().update(blob).set({ size }).where(eq(blob.id, first!.blobId));
    await db()
      .insert(textbookFile)
      .values(Array.from({ length: 298 }, (_, i) => ({ textbookId: id, kind: "track", name: `2-${i}`, blobId: first!.blobId, position: i + 2 })));
    await expect(teacher.teacher.textbooks.addTrack({ textbookId: id, name: "one more", file })).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE", message: "Не больше 300 треков" });
  });

  it("lose a track taken off together with its name in the structure and the draft, unless another track has the name (#460)", async () => {
    const id = await newTextbook("Track taken off");
    await rendered(id);
    const { revision } = await teacher.teacher.textbooks.structure({ id });
    const structure = { units: [{ title: "Unit 1", lessons: [lessonWith("1.1", ["1-01", "1-02"])] }] };
    await teacher.teacher.textbooks.saveStructure({ id, structure, revision, confirm: true });
    const confirmed = await teacher.teacher.textbooks.structure({ id });
    await teacher.teacher.textbooks.saveStructure({ id, structure: { units: [{ title: "Unit 1", lessons: [lessonWith("1.1", ["1-02"])] }] }, revision: confirmed.revision, confirm: false });

    const [one, two] = (await teacher.teacher.textbooks.get({ id })).tracks;
    await db().insert(textbookFile).values({ textbookId: id, kind: "track", name: "1-01", blobId: (await newTrack())!, position: 9 });
    await teacher.teacher.textbooks.removeTrack({ textbookId: id, trackId: one!.id });
    expect((await teacher.teacher.textbooks.structure({ id })).structure!.units[0]!.lessons[0]!.tracks).toEqual(["1-01", "1-02"]);

    await teacher.teacher.textbooks.removeTrack({ textbookId: id, trackId: two!.id });
    const after = await teacher.teacher.textbooks.structure({ id });
    const lesson = confirmed.structure!.units[0]!.lessons[0]!;
    expect(after.structure).toEqual({ units: [{ ...confirmed.structure!.units[0]!, lessons: [{ ...lesson, tracks: ["1-01"] }] }] });
    expect(after.draft!.units[0]!.lessons[0]!.tracks).toEqual([]);
    expect(after.problems).toEqual([]);
    expect((await fetchFile(teacherHeaders, two!.id, null)).status).toBe(404);
    await expect(teacher.teacher.textbooks.removeTrack({ textbookId: id, trackId: two!.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const [book] = (await teacher.teacher.textbooks.get({ id })).books;
    await expect(teacher.teacher.textbooks.removeTrack({ textbookId: id, trackId: book!.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  /** Runs `change` holding the set's row, starts `act` meanwhile, and answers what `act` gave once the row was free. */
  async function whileHeld<T>(id: string, change: (tx: Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0]) => Promise<unknown>, act: () => Promise<T>) {
    let locked!: () => void;
    let release!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    const holding = db().transaction(async (tx) => {
      await tx.select({ id: textbook.id }).from(textbook).where(eq(textbook.id, id)).for("update");
      locked();
      await released;
      await change(tx);
    });
    await isLocked;
    const acting = act();
    expect(await Promise.race([acting, new Promise((resolve) => setTimeout(() => resolve("waiting"), 1000))])).toBe("waiting");
    release();
    await holding;
    return acting;
  }

  it("add a name once when two additions meet: the second waits for the set, then finds it there (#460)", async () => {
    const id = await newTextbook("Two tracks at once");
    const [first, second] = [await newTrack(), await newTrack()];
    const added = await whileHeld(
      id,
      (tx) => tx.insert(textbookFile).values({ textbookId: id, kind: "track", name: "1-03", blobId: first, position: 2 }),
      () => teacher.teacher.textbooks.addTrack({ textbookId: id, name: "1-03", file: second }),
    );
    expect(added).toEqual({ added: false });
    expect(await trackNames(id)).toEqual(["1-01", "1-02", "1-03"]);
  });

  it("take a track off the structure saved while its removal waited, not off the one before (#460)", async () => {
    const id = await newTextbook("Removal meets a save");
    const [one] = (await teacher.teacher.textbooks.get({ id })).tracks;
    const saved = { units: [{ id: crypto.randomUUID(), title: "Unit 1", lessons: [{ id: crypto.randomUUID(), ...lessonWith("1.1", ["1-01", "1-02"]) }] }] };
    await whileHeld(
      id,
      (tx) => tx.update(textbook).set({ structure: saved }).where(eq(textbook.id, id)),
      () => teacher.teacher.textbooks.removeTrack({ textbookId: id, trackId: one!.id }),
    );
    const { structure } = await teacher.teacher.textbooks.structure({ id });
    expect(structure!.units[0]!.lessons[0]).toMatchObject({ title: "1.1", tracks: ["1-02"] });
  });

  /** A set with a three-page student's book and a two-page workbook, rendered. */
  async function twoBooks(title: string) {
    const [students, workbook] = [(await upload(teacherHeaders, "book", pdf(3))).body!.file!, (await upload(teacherHeaders, "book", pdf(2))).body!.file!];
    const { id } = await teacher.teacher.textbooks.create({
      title,
      level: "A2",
      books: [
        { kind: "students_book", name: "book.pdf", file: students },
        { kind: "workbook", name: "workbook.pdf", file: workbook },
      ],
      tracks: [],
    });
    return { id, found: await rendered(id) };
  }

  it("add, replace and take off any book; the only one is refused (#461)", async () => {
    const { id, found } = await twoBooks("Any book");
    const other = createServerCaller(otherHeaders).teacher.textbooks;
    const pages = { students_book: { from: 1, to: 3 }, workbook: { from: 1, to: 2 } };
    const { revision } = await teacher.teacher.textbooks.structure({ id });
    const structure = { units: [{ title: "Unit 1", lessons: [{ title: "1.1", pages, tracks: [], words: [] }] }] };
    await teacher.teacher.textbooks.saveStructure({ id, structure, revision, confirm: true });

    // A refused file leaves the book that is there.
    const track = (await upload(teacherHeaders, "track", mp3())).body!.file!;
    await expect(teacher.teacher.textbooks.replaceBook({ textbookId: id, kind: "students_book", name: "x.mp3", file: track })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await teacher.teacher.textbooks.get({ id })).books).toEqual(found.books);

    const shorter = (await upload(teacherHeaders, "book", pdf(2))).body!.file!;
    await teacher.teacher.textbooks.replaceBook({ textbookId: id, kind: "students_book", name: "book-2.pdf", file: shorter });
    expect((await rendered(id)).books.map((b) => [b.kind, b.pageCount])).toEqual([
      ["students_book", 2],
      ["workbook", 2],
    ]);
    expect((await fetchFile(teacherHeaders, found.books[0]!.id, "1")).status).toBe(404);
    const replaced = await teacher.teacher.textbooks.structure({ id });
    expect(replaced.structure!.units[0]!.lessons[0]!.pages).toEqual(pages);
    expect(replaced.problems).toEqual(["юнит 1, урок 1: в Student's Book 2 страниц, а урок доходит до 3"]);

    for (const kind of ["students_book", "workbook"] as const) {
      await expect(other.removeBook({ textbookId: id, kind })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    await expect(teacher.teacher.textbooks.removeBook({ textbookId: id, kind: "teachers_book" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await teacher.teacher.textbooks.removeBook({ textbookId: id, kind: "students_book" });
    expect((await teacher.teacher.textbooks.structure({ id })).structure!.units[0]!.lessons[0]!.pages).toEqual({ workbook: { from: 1, to: 2 } });
    await expect(teacher.teacher.textbooks.removeBook({ textbookId: id, kind: "workbook" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Это единственная книга учебника: её можно только заменить",
    });

    const again = (await upload(teacherHeaders, "book", pdf(1))).body!.file!;
    await expect(teacher.teacher.textbooks.addBook({ textbookId: id, kind: "workbook", name: "w.pdf", file: again })).rejects.toMatchObject({ message: "Workbook в учебнике уже есть" });
    await teacher.teacher.textbooks.addBook({ textbookId: id, kind: "students_book", name: "book-3.pdf", file: again });
    expect((await rendered(id)).books.map((b) => [b.kind, b.pageCount])).toEqual([
      ["students_book", 1],
      ["workbook", 2],
    ]);
  });

  it("keep one book when two removals meet: the second waits for the set, then finds its book the only one (#461)", async () => {
    const { id } = await twoBooks("Two removals at once");
    const removed = await whileHeld(
      id,
      (tx) => dropBook(tx, id, "students_book"),
      () => teacher.teacher.textbooks.removeBook({ textbookId: id, kind: "workbook" }).catch((e: unknown) => e),
    );
    expect(removed).toMatchObject({ code: "BAD_REQUEST" });
    expect((await teacher.teacher.textbooks.get({ id })).books.map((b) => b.kind)).toEqual(["workbook"]);
  });

  it("keep the last book the student sees beside a teacher's book, also when two removals meet (#480)", async () => {
    const { id } = await twoBooks("Last student book");
    const teachers = (await upload(teacherHeaders, "book", pdf(1))).body!.file!;
    await teacher.teacher.textbooks.addBook({ textbookId: id, kind: "teachers_book", name: "t.pdf", file: teachers });
    await rendered(id);
    const removed = await whileHeld(
      id,
      (tx) => dropBook(tx, id, "students_book"),
      () => teacher.teacher.textbooks.removeBook({ textbookId: id, kind: "workbook" }).catch((e: unknown) => e),
    );
    expect(removed).toMatchObject({ code: "BAD_REQUEST", message: "Это последняя книга, которую видит ученик: её можно только заменить" });
    await teacher.teacher.textbooks.removeBook({ textbookId: id, kind: "teachers_book" });
    expect((await teacher.teacher.textbooks.get({ id })).books.map((b) => b.kind)).toEqual(["workbook"]);
  });

  it("show no problems of the structure while a book is queued or rendering (#443)", async () => {
    const { id, found } = await twoBooks("Queued book");
    const { revision } = await teacher.teacher.textbooks.structure({ id });
    const structure = { units: [{ title: "Unit 1", lessons: [{ title: "1.1", pages: { workbook: { from: 1, to: 2 } }, tracks: [], words: [] }] }] };
    await teacher.teacher.textbooks.saveStructure({ id, structure, revision, confirm: true });
    const problems = async (renderStatus: string) => {
      await db().update(textbookFile).set({ renderStatus }).where(eq(textbookFile.id, found.books[1]!.id));
      return (await teacher.teacher.textbooks.structure({ id })).problems;
    };
    expect(await problems("queued")).toEqual([]);
    expect(await problems("rendering")).toEqual([]);
    expect(await problems("failed")).toEqual(["юнит 1, урок 1: Workbook нет в учебнике или её страницы ещё не готовы"]);
  });

  it("keep their files through the cleanup, however old", async () => {
    const id = await newTextbook("Kept set");
    await rendered(id);
    const files = await db().select({ blobId: textbookFile.blobId, id: textbookFile.id }).from(textbookFile).innerJoin(textbook, eq(textbook.id, textbookFile.textbookId)).where(eq(textbook.id, id));
    const [page] = await db().select({ blobId: textbookPage.blobId }).from(textbookPage).where(eq(textbookPage.fileId, files[0]!.id));
    const kept = [...files.map((f) => f.blobId), page!.blobId];
    for (const blobId of kept) await db().update(blob).set({ createdAt: new Date(Date.now() - 48 * 3_600_000) }).where(eq(blob.id, blobId));
    await removeUnreferencedBlobs(db());
    for (const blobId of kept) expect(await db().select().from(blob).where(eq(blob.id, blobId))).toHaveLength(1);
  });
});

