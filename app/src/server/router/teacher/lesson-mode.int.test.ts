import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LessonState } from "../../../domain/lesson-state";
import { closeDb, db } from "../../db/client";
import { textbookFile } from "../../db/schema";
import { env } from "../../env";
import { mp3, pdf } from "../../testing/files";
import { seedTeachers, signedInHeaders } from "../../testing/requests";
import { createServerCaller, handleTextbookUpload } from "../index";

// The lesson mode (#152): the panel opens the lesson from its plan, the
// stage gets what the lesson shows but never the note, the state is kept with
// the panel's counter so a late save never replaces a newer one, and nothing
// of another teacher's lesson is reachable. The textbook, the track and the
// warm-up are synthetic.

const [teacherA, teacherB] = seedTeachers as [(typeof seedTeachers)[number], (typeof seedTeachers)[number]];
let teacherHeaders: Headers;
let teacher: ReturnType<typeof createServerCaller>;
let other: ReturnType<typeof createServerCaller>;
let textbookId: string;
let lessonIds: Record<string, string>;
let warmupId: string;
let otherWarmupId: string;

const isoIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function upload(kind: "book" | "track", body: Buffer) {
  const response = await handleTextbookUpload(
    new Request(`${env().APP_URL}/api/files/textbooks?kind=${kind}`, { method: "PUT", headers: teacherHeaders, body: new Uint8Array(body) }),
  );
  return ((await response.json()) as { file: string }).file;
}

/** A student on the textbook with 1.1 passed and a lesson in two days, its plan: the warm-up, then 1.2. */
async function plannedLesson(firstName: string) {
  const { id: studentId } = await teacher.teacher.students.create({ firstName, lastName: "", level: "A2", timeZone: "Europe/Moscow" });
  await teacher.teacher.prep.setStudentTextbook({ studentId, textbookId, passedLessonId: lessonIds["1.1"]! });
  const { id: lessonId } = await teacher.teacher.schedule.addLesson({ studentId, date: isoIn(2), time: "10:00", durationMinutes: 45, intro: false });
  const plan = {
    stages: [
      { type: "material" as const, materialId: warmupId, minutes: 5 },
      { type: "book" as const, lessonId: lessonIds["1.2"]!, skip: "", minutes: 30 },
    ],
  };
  await teacher.teacher.prep.save({ lessonId, plan, homeworkId: null, revision: "" });
  return lessonId;
}

async function codeOf(call: Promise<unknown>) {
  try {
    await call;
    return "OK";
  } catch (error) {
    return error instanceof TRPCError ? error.code : String(error);
  }
}

beforeAll(async () => {
  teacherHeaders = await signedInHeaders(teacherA);
  teacher = createServerCaller(teacherHeaders);
  other = createServerCaller(await signedInHeaders(teacherB));

  const book = await upload("book", pdf(8));
  // The set has a teacher's book too (#414): the lesson mode never offers it to the stage.
  const teachersBook = await upload("book", pdf(3));
  const track = await upload("track", mp3());
  ({ id: textbookId } = await teacher.teacher.textbooks.create({
    title: "Lesson mode set",
    level: "A2",
    books: [
      { kind: "students_book", name: "book.pdf", file: book },
      { kind: "teachers_book", name: "teachers-book.pdf", file: teachersBook },
    ],
    tracks: [{ name: "1-02", file: track }],
  }));
  for (let i = 0; i < 100 && (await teacher.teacher.textbooks.get({ id: textbookId })).books[0]!.status !== "done"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const lesson = (title: string, from: number, tracks: string[] = []) => ({ title, pages: { students_book: { from, to: from + 1 } }, tracks, words: [] });
  const { revision } = await teacher.teacher.textbooks.structure({ id: textbookId });
  await teacher.teacher.textbooks.saveStructure({
    id: textbookId,
    structure: { units: [{ title: "Unit 1", lessons: [lesson("1.1", 2), lesson("1.2", 4, ["1-02"]), lesson("1.3", 6)] }] },
    revision,
    confirm: true,
  });
  lessonIds = Object.fromEntries(
    (await teacher.teacher.textbooks.structure({ id: textbookId })).structure!.units[0]!.lessons.map((l) => [l.title, l.id!]),
  );
  ({ id: warmupId } = await teacher.teacher.library.addWarmup({
    format: "questions",
    title: "Mode int warm-up",
    level: "A2",
    topic: "mode",
    ageGroup: "younger",
    questions: ["What is your favourite colour?"],
  }));
  ({ id: otherWarmupId } = await other.teacher.library.addWarmup({
    format: "questions",
    title: "Other teacher's warm-up",
    level: "A2",
    topic: "mode",
    ageGroup: "younger",
    questions: ["Not hers"],
  }));
});

afterAll(closeDb);

describe("lesson mode", () => {
  it("opens from the plan: the warm-up first, the book stage at the lesson's first page; the stage gets no note", async () => {
    const lessonId = await plannedLesson("Режим урока");
    const opened = await teacher.teacher.lessonMode.open({ lessonId });
    expect(opened.kept.revision).toBe(0);
    expect(opened.kept.state.current).toBe(0);
    expect(opened.kept.state.stages).toEqual([
      { type: "material", materialId: warmupId, minutes: 5, done: false, filter: "all", shown: [] },
      { type: "book", lessonId: lessonIds["1.2"], skip: "", minutes: 30, done: false, kind: "students_book", pages: { students_book: 4 } },
    ]);
    expect(opened.resources.books).toEqual([expect.objectContaining({ kind: "students_book", pageCount: 8 })]);
    expect(opened.resources.tracks).toEqual([{ name: "1-02", url: expect.stringMatching(/^\/api\/files\/textbooks\//) }]);
    expect(opened.resources.materials.find((m) => m.id === warmupId)).toMatchObject({ kind: "warmup", questions: ["What is your favourite colour?"] });
    // Another teacher's material is not offered.
    expect(opened.resources.materials.some((m) => m.id === otherWarmupId)).toBe(false);

    await teacher.teacher.lessonMode.saveNote({ lessonId, note: "Private to the teacher" });
    expect((await teacher.teacher.lessonMode.open({ lessonId })).note).toBe("Private to the teacher");
    const stage = await teacher.teacher.lessonMode.stage({ lessonId });
    expect(Object.keys(stage).sort()).toEqual(["kept", "lessonId", "resources"]);
    expect(JSON.stringify(stage)).not.toContain("Private to the teacher");
  });

  it("keeps the newer state: a save that arrives late changes nothing", async () => {
    const lessonId = await plannedLesson("Порядок сохранений");
    const { kept } = await teacher.teacher.lessonMode.open({ lessonId });
    const onBook: LessonState = { ...kept.state, current: 1, stages: kept.state.stages.map((s, i) => (i === 0 ? { ...s, done: true } : s)) };
    const onPage5: LessonState = {
      ...onBook,
      stages: onBook.stages.map((s) => (s.type === "book" ? { ...s, pages: { students_book: 5 } } : s)),
      track: { name: "1-02", playing: true, run: 1 },
    };

    // The panel saved revision 2, then revision 1 arrives late: refused, revision 2 stays.
    expect(await teacher.teacher.lessonMode.saveState({ lessonId, revision: 2, state: onPage5 })).toEqual({ saved: true });
    expect(await teacher.teacher.lessonMode.saveState({ lessonId, revision: 1, state: onBook })).toEqual({ saved: false });
    const stage = await teacher.teacher.lessonMode.stage({ lessonId });
    expect(stage.kept.revision).toBe(2);
    expect(stage.kept.state).toEqual(onPage5);
    // Opening again does not start the lesson over.
    expect((await teacher.teacher.lessonMode.open({ lessonId })).kept).toEqual({ revision: 2, state: onPage5 });
  });

  it("stops a kept track that was taken off the textbook, so the next save goes through (#460)", async () => {
    const lessonId = await plannedLesson("Трек убран");
    const { kept, resources } = await teacher.teacher.lessonMode.open({ lessonId });
    const playing: LessonState = { ...kept.state, track: { name: "1-02", playing: true, run: 1 } };
    await teacher.teacher.lessonMode.saveState({ lessonId, revision: 1, state: playing });
    const fileId = resources.tracks[0]!.url.split("/").at(-1)!;
    const [row] = await db().select().from(textbookFile).where(eq(textbookFile.id, fileId));
    await db().delete(textbookFile).where(eq(textbookFile.id, fileId));
    try {
      const opened = (await teacher.teacher.lessonMode.open({ lessonId })).kept;
      expect(opened).toEqual({ revision: 1, state: { ...playing, track: null } });
      // The panel, open all the while, still has the track — stopped, it is in the state too: saved without it (#471).
      const stopped: LessonState = { ...playing, track: { name: "1-02", playing: false, run: 1 } };
      expect(await teacher.teacher.lessonMode.saveState({ lessonId, revision: 2, state: stopped })).toEqual({ saved: true });
      expect((await teacher.teacher.lessonMode.stage({ lessonId })).kept).toEqual({ revision: 2, state: { ...playing, track: null } });
      expect(await teacher.teacher.lessonMode.saveState({ lessonId, revision: 3, state: { ...stopped, current: 1 } })).toEqual({ saved: true });
    } finally {
      // The other tests of this file use the same textbook.
      await db().insert(textbookFile).values(row!);
    }
  });

  it("opens a book stage left on a book since taken off the set on a book that is there (#461)", async () => {
    const lessonId = await plannedLesson("Книга убрана");
    const { kept } = await teacher.teacher.lessonMode.open({ lessonId });
    // The set has no workbook, as after «Убрать».
    const onWorkbook: LessonState = { ...kept.state, stages: kept.state.stages.map((s) => (s.type === "book" ? { ...s, kind: "workbook", pages: { workbook: 3 } } : s)) };
    await teacher.teacher.lessonMode.saveState({ lessonId, revision: 1, state: onWorkbook });
    const stage = (await teacher.teacher.lessonMode.stage({ lessonId })).kept.state.stages[1];
    expect(stage).toMatchObject({ type: "book", lessonId: lessonIds["1.2"], kind: "students_book" });
  });

  it("refuses a state with a lesson or a material the lesson cannot show", async () => {
    const lessonId = await plannedLesson("Чужие этапы");
    const { kept } = await teacher.teacher.lessonMode.open({ lessonId });
    const withMaterial = (materialId: string): LessonState => ({
      ...kept.state,
      stages: [...kept.state.stages, { type: "material", materialId, minutes: 0, done: false, filter: "all", shown: [] }],
    });
    expect(await codeOf(teacher.teacher.lessonMode.saveState({ lessonId, revision: 1, state: withMaterial(otherWarmupId) }))).toBe("BAD_REQUEST");
    expect(
      await codeOf(
        teacher.teacher.lessonMode.saveState({
          lessonId,
          revision: 1,
          state: { ...kept.state, stages: [{ ...kept.state.stages[1]!, lessonId: "00000000-0000-4000-8000-000000000000" }] },
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(await codeOf(teacher.teacher.lessonMode.saveState({ lessonId, revision: 1, state: { ...kept.state, current: 7 } }))).toBe("BAD_REQUEST");
    // Adding her own warm-up during the lesson is fine.
    expect(await teacher.teacher.lessonMode.saveState({ lessonId, revision: 1, state: withMaterial(warmupId) })).toEqual({ saved: true });
  });

  it("never puts the teacher's book on the stage: it is not offered, and a state showing it is refused (#414)", async () => {
    const lessonId = await plannedLesson("Без книги учителя");
    const { kept, resources } = await teacher.teacher.lessonMode.open({ lessonId });
    expect(resources.books.map((b) => b.kind)).toEqual(["students_book"]);
    const book = kept.state.stages[1]!;
    const onTeachersBook = { ...book, kind: "teachers_book", pages: { teachers_book: 2 } } as unknown as LessonState["stages"][number];
    expect(await codeOf(teacher.teacher.lessonMode.saveState({ lessonId, revision: 1, state: { ...kept.state, stages: [kept.state.stages[0]!, onTeachersBook] } }))).toBe(
      "BAD_REQUEST",
    );
    expect((await teacher.teacher.lessonMode.open({ lessonId })).kept.revision).toBe(0);

    // A lesson's teacher's book range (#415) never reaches the lesson mode either.
    const view = await teacher.teacher.textbooks.structure({ id: textbookId });
    for (let i = 0; i < 100 && (await teacher.teacher.textbooks.get({ id: textbookId })).books.some((b) => b.status !== "done"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const withRange = {
      units: view.structure!.units.map((u) => ({
        ...u,
        lessons: u.lessons.map((l) => (l.title === "1.2" ? { ...l, pages: { ...l.pages, teachers_book: { from: 2, to: 3 } } } : l)),
      })),
    };
    await teacher.teacher.textbooks.saveStructure({ id: textbookId, structure: withRange, revision: view.revision, confirm: true });
    const reopened = await teacher.teacher.lessonMode.open({ lessonId });
    expect(reopened.resources.lessons.find((l) => l.title === "1.2")!.pages).toEqual({ students_book: { from: 4, to: 5 } });

    // The panel gets the teacher's book with the lesson's range (#416); the stage gets nothing of it.
    const teachersBookId = (await teacher.teacher.textbooks.get({ id: textbookId })).books.find((b) => b.kind === "teachers_book")!.id;
    expect(reopened.teachersBook).toEqual({ fileId: teachersBookId, pageCount: 3, ranges: [{ lessonId: lessonIds["1.2"], from: 2, to: 3 }] });
    const stage = await teacher.teacher.lessonMode.stage({ lessonId });
    expect(JSON.stringify(stage)).not.toContain(teachersBookId);
    expect(JSON.stringify(stage)).not.toContain("teachers_book");
  });

  it("answers another teacher's lesson as a missing one, and leaves it alone", async () => {
    const lessonId = await plannedLesson("Чужой урок");
    const { kept } = await teacher.teacher.lessonMode.open({ lessonId });
    await teacher.teacher.lessonMode.saveNote({ lessonId, note: "Hers" });
    expect(await codeOf(other.teacher.lessonMode.open({ lessonId }))).toBe("NOT_FOUND");
    expect(await codeOf(other.teacher.lessonMode.stage({ lessonId }))).toBe("NOT_FOUND");
    expect(await codeOf(other.teacher.lessonMode.saveState({ lessonId, revision: 9, state: kept.state }))).toBe("NOT_FOUND");
    expect(await codeOf(other.teacher.lessonMode.saveNote({ lessonId, note: "Overwritten" }))).toBe("NOT_FOUND");
    const after = await teacher.teacher.lessonMode.open({ lessonId });
    expect(after.note).toBe("Hers");
    expect(after.kept.revision).toBe(0);
  });
});
