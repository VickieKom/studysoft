import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LINK_SESSION_COOKIES } from "../../access/links";
import { closeDb, db } from "../../db/client";
import { lesson as lessonTable, lessonPlan, lessonState, textbook, textbookVideoAccess } from "../../db/schema";
import { openTextbookVideos } from "../../library/textbook-videos";
import { env } from "../../env";
import { pdf } from "../../testing/files";
import { seedTeachers, signedInHeaders } from "../../testing/requests";
import { createServerCaller, handleRouterRequest, handleTextbookFileRequest, handleTextbookUpload } from "../index";

// Videos of a textbook set (#329): uploaded with the set as MP4, WebM or MOV
// up to 200 MB, marked on a lesson in the structure by name; a lesson's
// preparation takes one as a stage with tasks of the lesson's bank; opened
// from the preparation, the student watches it with those tasks copied,
// until an hour after the lesson's end — moved with the lesson, ended by
// cancelling it — and answers them as under a library video (#327); the
// lesson stage reviews the answers (#328). Only tasks fit for a video are
// offered, and a bank changed after the pick is refused. Nobody else gets
// its file. Added to a set and taken off it later (#462): refused while a
// lesson still to hold has it, else closed to the students, their answers
// kept. The video's bytes, the book and the tasks are synthetic.

const [teacherA, teacherB] = seedTeachers as [(typeof seedTeachers)[number], (typeof seedTeachers)[number]];
let teacherHeaders: Headers;
let teacher: ReturnType<typeof createServerCaller>;
let assistant: ReturnType<typeof createServerCaller>;
let textbookId: string;
let videoFileId: string;
let lessons: { id: string; title: string }[];

const run = crypto.randomUUID().slice(0, 8);
const MP4_HEAD = Buffer.from("\0\0\0\x18ftypisom\0\0\0\0isommp41", "latin1");
const isoIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const trueFalse = (prompt: string, answer: 0 | 1, exercise: string) => ({
  type: "single_choice",
  prompt,
  options: ["True", "False"],
  answer,
  topic: `textbook video ${run}`,
  skill: "listening",
  source: { book: "Workbook", unit: "1", page: "5", exercise },
});
// The voice task cannot go under a video (#327): offered tasks keep their bank positions, 0, 2 and 3.
const voiceTask = { type: "voice", prompt: "Say what the fox does.", topic: `textbook video ${run}`, skill: "speaking", source: { book: "Workbook", unit: "1", page: "5", exercise: "4" } };
const bankTasks = [trueFalse("The fox jumps.", 0, "1"), voiceTask, trueFalse("The fox sleeps.", 1, "2"), trueFalse("The fox sings.", 1, "3")];
const offered = [0, 2, 3];

async function upload(kind: "book" | "video", body: Uint8Array<ArrayBuffer>) {
  const response = await handleTextbookUpload(new Request(`${env().APP_URL}/api/files/textbooks?kind=${kind}`, { method: "PUT", headers: teacherHeaders, body }));
  return { status: response.status, body: (await response.json()) as { file?: string; error?: string } };
}

/** A new student who passed 1.1, with a lesson in two days and a link session; their caller and headers. */
async function studentWithLesson(firstName: string) {
  const { id: studentId } = await teacher.teacher.students.create({ firstName, lastName: "", level: "A2", timeZone: "Europe/Moscow" });
  await teacher.teacher.prep.setStudentTextbook({ studentId, textbookId, passedLessonId: lessons[0]!.id });
  const { id: lessonId } = await teacher.teacher.schedule.addLesson({ studentId, date: isoIn(2), time: "10:00", durationMinutes: 45, intro: false });
  const token = (await teacher.teacher.links.student({ studentId })).url.split("#")[1]!;
  const response = await handleRouterRequest(
    new Request(`${env().APP_URL}/api/trpc/links.exchange`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) }),
  );
  const cookie = response.headers.getSetCookie().find((c) => c.startsWith(`${LINK_SESSION_COOKIES.student}=`))!.split(";")[0]!;
  const headers = new Headers({ cookie });
  return { studentId, lessonId, headers, student: createServerCaller(headers) };
}

const bankRevision = async (lessonId: string) => (await teacher.teacher.prep.get({ lessonId })).textbookVideos[0]!.revision;
const videoStage = (tasks: number[], revision: string, fileId = videoFileId, lessonId = lessons[1]!.id) => ({
  type: "textbook_video" as const,
  fileId,
  lessonId,
  tasks,
  revision,
  minutes: 10,
});
/** Confirms `tasks` as the bank of lesson 1.2, replacing what it had. */
async function confirmBank(tasks: unknown[]) {
  await assistant.agent.saveTextbookLessonTasks({ textbookId, lessonId: lessons[1]!.id, tasks });
  const bank = (await teacher.teacher.textbooks.taskBank({ id: textbookId })).find((l) => l.lessonId === lessons[1]!.id)!;
  await teacher.teacher.textbooks.confirmBankLesson({ textbookId, lessonId: lessons[1]!.id, revision: bank.draft!.revision });
}
const savePlan = (lessonId: string, stages: unknown[]) => teacher.teacher.prep.save({ lessonId, plan: { stages }, homeworkId: null, revision: "" });
const fileStatus = async (headers: Headers, id: string) =>
  (await handleTextbookFileRequest(new Request(`${env().APP_URL}/api/files/textbooks/${id}`, { headers }), id, null)).status;

beforeAll(async () => {
  teacherHeaders = await signedInHeaders(teacherA);
  teacher = createServerCaller(teacherHeaders);
  assistant = createServerCaller(new Headers({ authorization: `Bearer ${(await teacher.teacher.assistant.createToken()).token}` }));
  const book = (await upload("book", new Uint8Array(pdf(6)))).body.file!;
  const video = (await upload("video", new Uint8Array(Buffer.concat([MP4_HEAD, Buffer.alloc(2000)])))).body.file!;
  ({ id: textbookId } = await teacher.teacher.textbooks.create({
    title: `Video set ${run}`,
    level: "A2",
    books: [{ kind: "students_book", name: "book.pdf", file: book }],
    tracks: [],
    videos: [{ name: "1-2-clip", file: video }],
  }));
  // The structure is checked against rendered pages: wait for the book.
  for (let i = 0; i < 100 && (await teacher.teacher.textbooks.get({ id: textbookId })).books[0]!.status !== "done"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const lesson = (title: string, from: number, videos: string[] = []) => ({ title, pages: { students_book: { from, to: from + 1 } }, tracks: [], videos, words: [] });
  const { revision } = await teacher.teacher.textbooks.structure({ id: textbookId });
  await teacher.teacher.textbooks.saveStructure({
    id: textbookId,
    structure: { units: [{ title: "Unit 1", lessons: [lesson("1.1", 1), lesson("1.2", 3, ["1-2-clip"]), lesson("1.3", 5)] }] },
    revision,
    confirm: true,
  });
  lessons = (await teacher.teacher.textbooks.structure({ id: textbookId })).structure!.units[0]!.lessons.map((l) => ({ id: l.id!, title: l.title }));
  await confirmBank(bankTasks);
  videoFileId = (await teacher.teacher.textbooks.get({ id: textbookId })).videos[0]!.id;
});

afterAll(closeDb);

describe("a textbook's videos", () => {
  it("are listed on the set and on the lesson they are marked on", async () => {
    expect((await teacher.teacher.textbooks.get({ id: textbookId })).videos).toEqual([{ id: videoFileId, name: "1-2-clip" }]);
    expect((await teacher.teacher.textbooks.lesson({ textbookId, lessonId: lessons[1]!.id })).videos).toEqual([{ id: videoFileId, name: "1-2-clip" }]);
    expect((await teacher.teacher.textbooks.lesson({ textbookId, lessonId: lessons[0]!.id })).videos).toEqual([]);
    expect(await fileStatus(teacherHeaders, videoFileId)).toBe(200);
  });

  it("refuses a file that is not MP4, WebM or MOV, and a set with a file that is not a video in the place of one", async () => {
    const flv = await upload("video", new Uint8Array(Buffer.concat([Buffer.from("FLV"), Buffer.alloc(64)])));
    expect(flv).toMatchObject({ status: 415, body: { error: expect.stringContaining("MP4") } });
    const book = (await upload("book", new Uint8Array(pdf(1)))).body.file!;
    const other = (await upload("book", new Uint8Array(pdf(1)))).body.file!;
    await expect(
      teacher.teacher.textbooks.create({ title: "Not a video", level: "A2", books: [{ kind: "students_book", name: "b.pdf", file: book }], tracks: [], videos: [{ name: "x", file: other }] }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("make a stage of the preparation with bank tasks; opened from it, the student watches with those tasks and answers; the stage reviews them", async () => {
    const { lessonId, headers, student } = await studentWithLesson("Видео учебника");
    const bystander = await studentWithLesson("Без видео учебника");
    const prep = await teacher.teacher.prep.get({ lessonId });
    expect(prep.textbookVideos).toEqual([
      {
        fileId: videoFileId,
        name: "1-2-clip",
        lessonId: lessons[1]!.id,
        lessonTitle: "1.2",
        tasks: offered.map((index) => ({ index, prompt: bankTasks[index]!.prompt })),
        revision: expect.any(String),
      },
    ]);

    // Not opened until the plan has the stage and the teacher opens it.
    await expect(teacher.teacher.prep.openTextbookVideo({ lessonId, fileId: videoFileId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await savePlan(lessonId, [videoStage([0, 2], await bankRevision(lessonId))]);
    expect(await student.student.videos.list()).toEqual([]);
    expect(await fileStatus(headers, videoFileId)).toBe(404);
    await teacher.teacher.prep.openTextbookVideo({ lessonId, fileId: videoFileId });
    expect((await teacher.teacher.prep.get({ lessonId })).openedVideos).toEqual([videoFileId]);

    expect(await student.student.videos.list()).toEqual([
      { id: videoFileId, title: "1-2-clip", fileUrl: `/api/files/textbooks/${videoFileId}`, link: null, hasTasks: true },
    ]);
    const shown = (await student.student.videos.tasks({ id: videoFileId }))!;
    expect(shown.tasks.map((t) => t.prompt)).toEqual(["The fox jumps.", "The fox sleeps."]);
    expect(JSON.stringify(shown)).not.toMatch(/"answer"/);
    expect(await fileStatus(headers, videoFileId)).toBe(200);
    expect(await fileStatus(bystander.headers, videoFileId)).toBe(404);

    // Answered as under a library video: right on the jump, wrong on the sleep; the stage reviews them.
    await student.student.videos.submitTasks({
      id: videoFileId,
      revision: shown.revision,
      answers: [
        { type: "single_choice", choice: 0 },
        { type: "single_choice", choice: 0 },
      ],
    });
    const [reviewed] = await teacher.teacher.lessonMode.videos({ lessonId });
    expect(reviewed).toMatchObject({ id: videoFileId, title: "1-2-clip", answered: true });
    expect(reviewed!.tasks.map((t) => [t.prompt, t.answer, t.verdict])).toEqual([
      ["The fox jumps.", "True", true],
      ["The fox sleeps.", "True", false],
    ]);

    // Once an hour after the lesson's end has passed, it is gone for the student, their file is not served, and it is not opened again.
    await db().update(lessonTable).set({ startsAt: new Date(Date.now() - (45 + 61) * 60_000) }).where(eq(lessonTable.id, lessonId));
    expect(await student.student.videos.list()).toEqual([]);
    expect(await fileStatus(headers, videoFileId)).toBe(404);
    await expect(teacher.teacher.prep.openTextbookVideo({ lessonId, fileId: videoFileId })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("follows its lesson: moved later, the access ends an hour after the new end; cancelled, it ends at once", async () => {
    const { studentId, lessonId, headers, student } = await studentWithLesson("Перенос видео учебника");
    await savePlan(lessonId, [videoStage([0], await bankRevision(lessonId))]);
    await teacher.teacher.prep.openTextbookVideo({ lessonId, fileId: videoFileId });
    const [row] = await db().select({ startsAt: lessonTable.startsAt, teacherId: lessonTable.teacherId }).from(lessonTable).where(eq(lessonTable.id, lessonId));
    const afterFirstEnd = new Date(row!.startsAt.getTime() + (45 + 61) * 60_000);
    expect(await openTextbookVideos(db(), row!.teacherId, studentId, afterFirstEnd)).toEqual([]);

    await teacher.teacher.schedule.move({ lessonId, date: isoIn(9), time: "10:00" });
    expect((await openTextbookVideos(db(), row!.teacherId, studentId, afterFirstEnd)).map((v) => v.id)).toEqual([videoFileId]);

    await teacher.teacher.schedule.cancel({ lessonId, charged: false });
    expect(await student.student.videos.list()).toEqual([]);
    expect(await fileStatus(headers, videoFileId)).toBe(404);
  });

  it("open from the lesson going on and from a later one, takes the answers to the lesson going on (#382)", async () => {
    const { studentId, lessonId: now, student } = await studentWithLesson("Видео двух уроков");
    const { id: later } = await teacher.teacher.schedule.addLesson({ studentId, date: isoIn(4), time: "10:00", durationMinutes: 45, intro: false });
    for (const id of [now, later]) {
      await savePlan(id, [videoStage(id === now ? [0] : [2], await bankRevision(id))]);
    }
    await teacher.teacher.prep.openTextbookVideo({ lessonId: now, fileId: videoFileId });
    // The first lesson is going on: started ten minutes ago.
    await db().update(lessonTable).set({ startsAt: new Date(Date.now() - 10 * 60_000) }).where(eq(lessonTable.id, now));
    // The later lesson's preparation opens the same video.
    await teacher.teacher.prep.openTextbookVideo({ lessonId: later, fileId: videoFileId });

    const shown = (await student.student.videos.tasks({ id: videoFileId }))!;
    expect(shown.tasks.map((t) => t.prompt)).toEqual(["The fox jumps."]);
    await student.student.videos.submitTasks({ id: videoFileId, revision: shown.revision, answers: [{ type: "single_choice", choice: 0 }] });
    const [reviewed] = await teacher.teacher.lessonMode.videos({ lessonId: now });
    expect(reviewed).toMatchObject({ id: videoFileId, answered: true });
    expect(reviewed!.tasks.map((t) => [t.prompt, t.verdict])).toEqual([["The fox jumps.", true]]);
  });

  it("refuses a set with two videos of one name, as «clip.mp4» and «clip.mov» are (#382)", async () => {
    const book = (await upload("book", new Uint8Array(pdf(1)))).body.file!;
    const clip = async () => (await upload("video", new Uint8Array(Buffer.concat([MP4_HEAD, Buffer.alloc(2000)])))).body.file!;
    await expect(
      teacher.teacher.textbooks.create({
        title: `Two clips ${run}`,
        level: "A2",
        books: [{ kind: "students_book", name: "b.pdf", file: book }],
        tracks: [],
        videos: [
          { name: "clip", file: await clip() },
          { name: "clip", file: await clip() },
        ],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("«clip»") });
  });

  it("is not opened, nor its plan saved, with tasks picked from a bank that changed since; picked anew, it is", async () => {
    const { lessonId, student } = await studentWithLesson("Новый банк видео");
    const before = await bankRevision(lessonId);
    await savePlan(lessonId, [videoStage([2], before)]);
    // The lesson mode keeps the plan's stages from its opening (#381).
    await teacher.teacher.lessonMode.open({ lessonId });
    // The bank is replaced: position 2 is another task now.
    await confirmBank([trueFalse("The fox runs.", 0, "5"), trueFalse("The fox hides.", 0, "6"), trueFalse("The fox eats.", 0, "7")]);
    await expect(teacher.teacher.prep.openTextbookVideo({ lessonId, fileId: videoFileId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await student.student.videos.list()).toEqual([]);
    // Nor does the lesson stage, opened before, show the bank's new tasks at those positions (#381).
    expect(await teacher.teacher.lessonMode.videos({ lessonId })).toEqual([]);
    await expect(savePlan(lessonId, [videoStage([2], before)])).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(/изменились/) });

    const after = await bankRevision(lessonId);
    expect(after).not.toBe(before);
    await savePlan(lessonId, [videoStage([2], after)]);
    await teacher.teacher.prep.openTextbookVideo({ lessonId, fileId: videoFileId });
    expect((await student.student.videos.tasks({ id: videoFileId }))!.tasks.map((t) => t.prompt)).toEqual(["The fox eats."]);
    await confirmBank(bankTasks);
  });

  it("refuses a stage with a video or a task the lesson does not have, or a task that cannot go under a video", async () => {
    const { lessonId } = await studentWithLesson("Чужое видео учебника");
    const revision = await bankRevision(lessonId);
    await expect(savePlan(lessonId, [videoStage([7], revision)])).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // The voice task, at position 1.
    await expect(savePlan(lessonId, [videoStage([1], revision)])).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(savePlan(lessonId, [videoStage([0], revision, crypto.randomUUID())])).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(savePlan(lessonId, [videoStage([0], revision, videoFileId, lessons[2]!.id)])).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("are refused in the structure by a name the set has no video for, as a track is", async () => {
    const { structure, revision } = await teacher.teacher.textbooks.structure({ id: textbookId });
    const typo = { units: structure!.units.map((u) => ({ ...u, lessons: u.lessons.map((l, i) => (i === 1 ? { ...l, videos: ["1-2-clp"] } : l)) })) };
    await expect(teacher.teacher.textbooks.saveStructure({ id: textbookId, structure: typo, revision, confirm: true })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("видео «1-2-clp» нет в учебнике"),
    });
  });
});

describe("adding a video to a set and taking it off (#462)", () => {
  const videoBytes = () => new Uint8Array(Buffer.concat([MP4_HEAD, Buffer.alloc(2000)]));
  const names = async () => (await teacher.teacher.textbooks.get({ id: textbookId })).videos.map((v) => v.name);
  const take = (videoId: string) => teacher.teacher.textbooks.removeVideo({ textbookId, videoId });
  const send = async (name: string) => teacher.teacher.textbooks.addVideo({ textbookId, name, file: (await upload("video", videoBytes())).body.file! });

  /** Adds a video to the set and marks it on 1.2; its file id. */
  async function newVideo(name: string): Promise<string> {
    expect(await send(name)).toEqual({ added: true });
    const { structure, revision } = await teacher.teacher.textbooks.structure({ id: textbookId });
    const marked = { units: structure!.units.map((u) => ({ ...u, lessons: u.lessons.map((l, i) => (i === 1 ? { ...l, videos: [...(l.videos ?? []), name] } : l)) })) };
    await teacher.teacher.textbooks.saveStructure({ id: textbookId, structure: marked, revision, confirm: true });
    return (await teacher.teacher.textbooks.get({ id: textbookId })).videos.find((v) => v.name === name)!.id;
  }
  const lessonNames = async () => (await teacher.teacher.textbooks.structure({ id: textbookId })).structure!.units[0]!.lessons[1]!.videos;

  /** What a refused call says. */
  async function refusalOf(call: Promise<unknown>): Promise<string> {
    const error = await call.then(
      () => new Error("not refused"),
      (e: { code?: string; message: string }) => (e.code === "BAD_REQUEST" ? e : new Error(`${e.code}: ${e.message}`)),
    );
    return error.message;
  }

  /** Runs `change` in a transaction, starts `act` before it commits, and answers what `act` gave after. */
  async function whileOpen<T>(change: (tx: Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0]) => Promise<unknown>, act: () => Promise<T>): Promise<T> {
    let changed!: () => void;
    let release!: () => void;
    const isChanged = new Promise<void>((resolve) => (changed = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    const holding = db().transaction(async (tx) => {
      await change(tx);
      changed();
      await released;
    });
    await isChanged;
    const acting = act();
    const first = await Promise.race([acting.catch(() => "failed"), new Promise((resolve) => setTimeout(() => resolve("waiting"), 1000))]);
    release();
    await holding;
    const result = await acting;
    expect(first).toBe("waiting");
    return result;
  }

  it("adds one of each name, a video only, to this teacher's set only", async () => {
    expect(await send("added-clip")).toEqual({ added: true });
    expect(await send("added-clip")).toEqual({ added: false });
    expect(await names()).toEqual(["1-2-clip", "added-clip"]);
    const book = (await upload("book", new Uint8Array(pdf(1)))).body.file!;
    expect(await refusalOf(teacher.teacher.textbooks.addVideo({ textbookId, name: "a book", file: book }))).toContain("Файл не найден");
    const other = createServerCaller(await signedInHeaders(teacherB));
    const added = (await teacher.teacher.textbooks.get({ id: textbookId })).videos[1]!.id;
    await expect(other.teacher.textbooks.addVideo({ textbookId, name: "theirs", file: book })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(other.teacher.textbooks.removeVideo({ textbookId, videoId: added })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(take((await teacher.teacher.textbooks.get({ id: textbookId })).books[0]!.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await take(added)).toEqual({ ok: true });
    expect(await names()).toEqual(["1-2-clip"]);
  });

  it("is taken off once its lesson is held: closed to the student, off the structure, the answers kept with the lesson", async () => {
    const fileId = await newVideo("held-clip");
    const { studentId, lessonId, headers, student } = await studentWithLesson("Убранное видео");
    await savePlan(lessonId, [videoStage([0, 2], await bankRevision(lessonId), fileId)]);
    await teacher.teacher.prep.openTextbookVideo({ lessonId, fileId });
    const { revision } = (await student.student.videos.tasks({ id: fileId }))!;
    await student.student.videos.submitTasks({
      id: fileId,
      revision,
      answers: [
        { type: "single_choice", choice: 0 },
        { type: "single_choice", choice: 0 },
      ],
    });
    expect(await refusalOf(take(fileId))).toMatch(/^Видео «held-clip» стоит в плане урока: Убранное видео, \d+ \S+$/);
    expect(await fileStatus(headers, fileId)).toBe(200);

    // Held, and still within the hour the video stays open.
    await db().update(lessonTable).set({ status: "held", startsAt: new Date(Date.now() - 10 * 60_000) }).where(eq(lessonTable.id, lessonId));
    expect(await fileStatus(headers, fileId)).toBe(200);
    expect(await take(fileId)).toEqual({ ok: true });
    expect(await fileStatus(headers, fileId)).toBe(404);
    expect(await fileStatus(teacherHeaders, fileId)).toBe(404);
    expect(await student.student.videos.list()).toEqual([]);
    expect(await db().select().from(textbookVideoAccess).where(eq(textbookVideoAccess.fileId, fileId))).toEqual([]);
    expect(await lessonNames()).toEqual(["1-2-clip"]);

    const [past] = await teacher.teacher.schedule.history({ studentId });
    expect(past!.videoAnswers).toEqual([
      {
        id: expect.any(String),
        title: "held-clip",
        tasks: [
          { prompt: "The fox jumps.", answer: "True", verdict: true },
          { prompt: "The fox sleeps.", answer: "True", verdict: false },
        ],
      },
    ]);
    expect((await assistant.agent.studentContext({ studentId })).recentLessons[0]!.stages).toEqual([{ kind: "textbook_video", title: "held-clip" }]);
  });

  it("is refused while a lesson that ended long ago is not marked; marked in any way, it lets the video go (#483)", async () => {
    for (const status of ["held", "missed", "cancelled"]) {
      const fileId = await newVideo(`unmarked-${status}`);
      const { lessonId } = await studentWithLesson("Не отмечен");
      await savePlan(lessonId, [videoStage([0], await bankRevision(lessonId), fileId)]);
      await db().update(lessonTable).set({ startsAt: new Date(Date.now() - 3 * 86_400_000) }).where(eq(lessonTable.id, lessonId));
      expect(await refusalOf(take(fileId))).toMatch(new RegExp(`^Видео «unmarked-${status}» стоит в плане урока: Не отмечен, \\d+ \\S+$`));
      await db().update(lessonTable).set({ status }).where(eq(lessonTable.id, lessonId));
      expect(await take(fileId)).toEqual({ ok: true });
    }
  });

  it("is refused while the assistant's draft has it, or the lesson going on after its plan has dropped it", async () => {
    const fileId = await newVideo("kept-clip");
    const { lessonId } = await studentWithLesson("Видео в черновике");
    const stage = videoStage([0], await bankRevision(lessonId), fileId);
    await assistant.agent.saveLessonPlan({ lessonId, plan: { stages: [stage] } });
    expect(await refusalOf(take(fileId))).toContain("Видео в черновике");
    await db().delete(lessonPlan).where(eq(lessonPlan.lessonId, lessonId));

    await savePlan(lessonId, [stage]);
    await teacher.teacher.lessonMode.open({ lessonId });
    await db().delete(lessonPlan).where(eq(lessonPlan.lessonId, lessonId));
    expect(await refusalOf(take(fileId))).toContain("Видео в черновике");
    await db().delete(lessonState).where(eq(lessonState.lessonId, lessonId));
    expect(await take(fileId)).toEqual({ ok: true });
  });

  it("taken off while a plan with it is saved: the plan waits and is refused; a plan saved first has the video refused", async () => {
    const fileId = await newVideo("race-clip");
    const { lessonId } = await studentWithLesson("Гонка видео");
    const stage = videoStage([0], await bankRevision(lessonId), fileId);
    const [own] = await db().select({ structure: textbook.structure, teacherId: textbook.teacherId }).from(textbook).where(eq(textbook.id, textbookId));
    const structure = own!.structure as { units: { lessons: { videos?: string[] }[] }[] };
    const without = { units: structure.units.map((u) => ({ ...u, lessons: u.lessons.map((l) => ({ ...l, videos: (l.videos ?? []).filter((v) => v !== "race-clip") })) })) };

    const plan = await whileOpen(
      (tx) => tx.update(textbook).set({ structure: without }).where(eq(textbook.id, textbookId)),
      () => refusalOf(savePlan(lessonId, [stage])),
    );
    expect(plan).toContain("такого видео нет в уроке учебника ученика");
    await db().update(textbook).set({ structure }).where(eq(textbook.id, textbookId));

    const removal = await whileOpen(
      async (tx) => {
        await tx.select({ id: textbook.id }).from(textbook).where(eq(textbook.id, textbookId)).for("share");
        await tx.insert(lessonPlan).values({ lessonId, teacherId: own!.teacherId, plan: { stages: [stage] } });
      },
      () => refusalOf(take(fileId)),
    );
    expect(removal).toContain("в плане урока: Гонка видео");
    await db().delete(lessonPlan).where(eq(lessonPlan.lessonId, lessonId));
    expect(await take(fileId)).toEqual({ ok: true });
  });
});
