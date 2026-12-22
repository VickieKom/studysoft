import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, db } from "../../db/client";
import { homework, lesson as lessonTable, lessonPlan, student as studentTable, textbook, textbookFile, textbookLessonTasks, textbookPage, textbookVideoAccess } from "../../db/schema";
import { env } from "../../env";
import { mp3, pdf } from "../../testing/files";
import { seedTeachers, signedInHeaders } from "../../testing/requests";
import { createServerCaller, handleTextbookUpload } from "../index";

// «Удалить учебник» (#463): a set nobody uses goes with everything in it; one
// a student has, or the plan of a lesson still to hold uses, is refused with
// both named. A past lesson does not hold it. A choice and a plan written
// while the set is deleted are seen, or find it gone. The files are synthetic.

const [teacherA, teacherB] = seedTeachers as [(typeof seedTeachers)[number], (typeof seedTeachers)[number]];
let teacherHeaders: Headers;
let teacher: ReturnType<typeof createServerCaller>;
let other: ReturnType<typeof createServerCaller>;
let assistant: ReturnType<typeof createServerCaller>;

const isoIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function upload(kind: "book" | "track" | "video", body: Buffer) {
  const response = await handleTextbookUpload(
    new Request(`${env().APP_URL}/api/files/textbooks?kind=${kind}`, { method: "PUT", headers: teacherHeaders, body: new Uint8Array(body) }),
  );
  return ((await response.json()) as { file: string }).file;
}

/** A set of a two-page book, a track and a video on its lesson 1.1, confirmed; its id, that lesson's and the video's. */
async function newSet(title: string) {
  const video = Buffer.concat([Buffer.from("\0\0\0\x18ftypisom\0\0\0\0isommp41", "latin1"), Buffer.alloc(200)]);
  const { id } = await teacher.teacher.textbooks.create({
    title,
    level: "A2",
    books: [{ kind: "students_book", name: "book.pdf", file: await upload("book", pdf(2)) }],
    tracks: [{ name: "1-01", file: await upload("track", mp3()) }],
    videos: [{ name: "clip", file: await upload("video", video) }],
  });
  for (let i = 0; i < 100 && (await teacher.teacher.textbooks.get({ id })).books[0]!.status !== "done"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const { revision } = await teacher.teacher.textbooks.structure({ id });
  const lesson = { title: "1.1", pages: { students_book: { from: 1, to: 2 } }, tracks: ["1-01"], videos: ["clip"], words: [] };
  await teacher.teacher.textbooks.saveStructure({ id, structure: { units: [{ title: "Unit 1", lessons: [lesson] }] }, revision, confirm: true });
  const structure = (await teacher.teacher.textbooks.structure({ id })).structure!;
  return { id, lessonId: structure.units[0]!.lessons[0]!.id!, videoId: (await teacher.teacher.textbooks.get({ id })).videos[0]!.id };
}

async function newStudent(firstName: string, textbookId: string | null) {
  const { id: studentId } = await teacher.teacher.students.create({ firstName, lastName: "", level: "A2", timeZone: "Europe/Moscow" });
  await teacher.teacher.prep.setStudentTextbook({ studentId, textbookId, passedLessonId: null });
  const { id: lessonId } = await teacher.teacher.schedule.addLesson({ studentId, date: isoIn(3), time: "10:00", durationMinutes: 45, intro: false });
  return { studentId, lessonId };
}

const bookPlan = (lessonId: string) => ({ stages: [{ type: "book" as const, lessonId, skip: "", minutes: 30 }] });
const savePlan = (lessonId: string, bookLessonId: string) => teacher.teacher.prep.save({ lessonId, plan: bookPlan(bookLessonId), homeworkId: null, revision: "" });
const unset = (studentId: string) => teacher.teacher.prep.setStudentTextbook({ studentId, textbookId: null, passedLessonId: null });
const remove = (id: string) => teacher.teacher.textbooks.delete({ id });

/** What a refused call says. */
async function refusalOf(call: Promise<unknown>): Promise<string> {
  const error = await call.then(
    () => new Error("not refused"),
    (e: { code?: string; message: string }) => (e.code === "BAD_REQUEST" ? e : new Error(`${e.code}: ${e.message}`)),
  );
  return error.message;
}

type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** Runs `change` in a transaction, starts `act`, runs `more` while `act` waits, commits, and answers what `act` gave. */
async function whileOpen<T>(change: (tx: Tx) => Promise<unknown>, act: () => Promise<T>, more?: (tx: Tx) => Promise<unknown>): Promise<T> {
  let changed!: () => void;
  let release!: () => void;
  const isChanged = new Promise<void>((resolve) => (changed = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const holding = db().transaction(async (tx) => {
    await change(tx);
    changed();
    await released;
    await more?.(tx);
  });
  await isChanged;
  const acting = act();
  expect(await Promise.race([acting.catch(() => "failed"), new Promise((resolve) => setTimeout(() => resolve("waiting"), 1000))])).toBe("waiting");
  release();
  await holding;
  return acting;
}

beforeAll(async () => {
  teacherHeaders = await signedInHeaders(teacherA);
  teacher = createServerCaller(teacherHeaders);
  other = createServerCaller(await signedInHeaders(teacherB));
  assistant = createServerCaller(new Headers({ authorization: `Bearer ${(await teacher.teacher.assistant.createToken()).token}` }));
});

afterAll(closeDb);

describe("deleting a textbook set", () => {
  it("takes its files, pages, task bank and video access; a past lesson and a linked game stay", async () => {
    const { id, lessonId: bookLesson, videoId } = await newSet("Deleted set");
    const task = { type: "single_choice", prompt: "A?", options: ["a", "b"], answer: 0, topic: "t", skill: "reading", source: { book: "Workbook", unit: "1", page: "5", exercise: "1" } };
    await assistant.agent.saveTextbookLessonTasks({ textbookId: id, lessonId: bookLesson, tasks: [task] });
    const { id: gameId } = await teacher.teacher.library.addGame({
      title: "Linked game",
      level: "A2",
      topic: "delete",
      ageGroup: "younger",
      html: "<!doctype html><title>g</title>",
      textbookId: id,
      textbookLessonId: bookLesson,
    });
    const { studentId, lessonId } = await newStudent("Прошлый урок", id);
    await savePlan(lessonId, bookLesson);
    await db().insert(textbookVideoAccess).values({ teacherId: (await db().select().from(textbook).where(eq(textbook.id, id)))[0]!.teacherId, studentId, fileId: videoId, lessonId, tasks: [] });
    await db()
      .update(lessonTable)
      .set({ status: "held", unit: "Unit 1 · 1.1", note: "Kept note", startsAt: new Date(Date.now() - 3 * 86_400_000) })
      .where(eq(lessonTable.id, lessonId));
    // A deleted student's row still names the set.
    const gone = await newStudent("Удалён", id);
    await db().update(studentTable).set({ deletedAt: new Date() }).where(eq(studentTable.id, gone.studentId));
    await unset(studentId);
    const files = await db().select({ id: textbookFile.id }).from(textbookFile).where(eq(textbookFile.textbookId, id));
    expect(files).toHaveLength(3);

    await expect(other.teacher.textbooks.delete({ id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await remove(id)).toEqual({ ok: true });
    await expect(remove(id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect((await teacher.teacher.textbooks.list()).map((t) => t.id)).not.toContain(id);
    for (const file of files) expect(await db().select().from(textbookPage).where(eq(textbookPage.fileId, file.id))).toEqual([]);
    expect(await db().select().from(textbookFile).where(eq(textbookFile.textbookId, id))).toEqual([]);
    expect(await db().select().from(textbookLessonTasks).where(eq(textbookLessonTasks.textbookId, id))).toEqual([]);
    expect(await db().select().from(textbookVideoAccess).where(eq(textbookVideoAccess.fileId, videoId))).toEqual([]);
    const [held] = await db().select({ unit: lessonTable.unit, note: lessonTable.note }).from(lessonTable).where(eq(lessonTable.id, lessonId));
    expect(held).toEqual({ unit: "Unit 1 · 1.1", note: "Kept note" });
    expect((await assistant.agent.studentContext({ studentId })).recentLessons[0]).toMatchObject({
      bookLesson: "Unit 1 · 1.1",
      note: "Kept note",
      stages: [{ kind: "book", title: null }],
    });
    expect(await teacher.teacher.library.get({ id: gameId })).toMatchObject({ title: "Linked game" });
  });

  it("is refused while a student has it or a plan or a draft of a lesson to hold uses it, naming each", async () => {
    const { id, lessonId: bookLesson } = await newSet("Used set");
    const anna = await newStudent("Анна", id);
    const boris = await newStudent("Борис", id);
    await savePlan(anna.lessonId, bookLesson);
    await assistant.agent.saveLessonPlan({ lessonId: boris.lessonId, plan: bookPlan(bookLesson) });
    const both = await refusalOf(remove(id));
    expect(both).toContain("выбран у учеников: Анна, Борис");
    expect(both).toMatch(/в плане уроков: Анна, \d+ \S+; Борис, \d+ \S+$/);

    await unset(anna.studentId);
    await unset(boris.studentId);
    const plans = await refusalOf(remove(id));
    expect(plans).not.toContain("выбран");
    await db().update(lessonTable).set({ status: "cancelled" }).where(eq(lessonTable.id, anna.lessonId));
    expect(await refusalOf(remove(id))).toMatch(/— в плане урока: Борис, \d+ \S+$/);
    await db().delete(lessonPlan).where(eq(lessonPlan.lessonId, boris.lessonId));
    expect(await remove(id)).toEqual({ ok: true });
  });

  it("is refused while a lesson that ended long ago is not marked; marked in any way, it lets the set go (#483)", async () => {
    for (const status of ["held", "missed", "cancelled"]) {
      const { id, lessonId: bookLesson } = await newSet(`Unmarked, then ${status}`);
      const { studentId, lessonId } = await newStudent("Не отмечен", id);
      await savePlan(lessonId, bookLesson);
      await unset(studentId);
      await db().update(lessonTable).set({ startsAt: new Date(Date.now() - 3 * 86_400_000) }).where(eq(lessonTable.id, lessonId));
      expect(await refusalOf(remove(id))).toMatch(/^Учебник используется — в плане урока: Не отмечен, \d+ \S+$/);
      await db().update(lessonTable).set({ status }).where(eq(lessonTable.id, lessonId));
      expect(await remove(id)).toEqual({ ok: true });
    }
  });

  it("waits for a student being given the set, then names them", async () => {
    const { id } = await newSet("Chosen meanwhile");
    const { studentId } = await newStudent("Выбирает", null);
    const said = await whileOpen(
      (tx) => tx.update(studentTable).set({ textbookId: id }).where(eq(studentTable.id, studentId)),
      () => refusalOf(remove(id)),
    );
    expect(said).toContain("выбран у ученика: Выбирает");
  });

  it("leaves no plan for it: a save waits for the student's change of textbook, then is checked against the new one", async () => {
    const { id, lessonId: bookLesson } = await newSet("Planned meanwhile");
    const { studentId, lessonId } = await newStudent("Планируется", id);
    const said = await whileOpen(
      (tx) => tx.update(studentTable).set({ textbookId: null }).where(eq(studentTable.id, studentId)),
      () => refusalOf(savePlan(lessonId, bookLesson)),
    );
    expect(said).toContain("такого урока нет в учебнике ученика");
    expect(await remove(id)).toEqual({ ok: true });
  });

  it("saves a plan beside the publishing of its homework without a deadlock: the save waits, then finds it published", async () => {
    const { id, lessonId: bookLesson } = await newSet("Homework meanwhile");
    const { studentId, lessonId } = await newStudent("С домашкой", id);
    const [{ teacherId }] = (await db().select({ teacherId: textbook.teacherId }).from(textbook).where(eq(textbook.id, id))) as [{ teacherId: string }];
    const [draft] = await db().insert(homework).values({ teacherId, studentId, title: "К уроку", document: { version: 1, title: "К уроку", tasks: [] } }).returning({ id: homework.id });
    // Publishing takes the homework, then the student.
    const said = await whileOpen(
      async (tx) => {
        await tx.select({ id: homework.id }).from(homework).where(eq(homework.id, draft!.id)).for("update");
        await tx.update(homework).set({ status: "published" }).where(eq(homework.id, draft!.id));
      },
      () => refusalOf(teacher.teacher.prep.save({ lessonId, plan: bookPlan(bookLesson), homeworkId: draft!.id, revision: "" })),
      (tx) => tx.select({ id: studentTable.id }).from(studentTable).where(eq(studentTable.id, studentId)).for("update"),
    );
    expect(said).toContain("Домашка к уроку — черновик этого ученика");
  });
});
