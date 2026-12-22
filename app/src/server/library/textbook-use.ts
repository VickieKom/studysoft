// Who uses a textbook set or its video, deleting a set nobody uses (#463) and
// taking off a video no lesson still to hold needs (#462). A set is in
// use while a student has it chosen or the plan of a lesson still to hold —
// approved or the assistant's draft — has a stage from it. Past lessons do not
// hold it: they keep their book lesson, note and words, written on them, and
// a stage from the set reads «удалён» (product owner, 2026-12-22).
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { dayMonthIn } from "../../domain/schedule";
import type { PlanStage } from "../../domain/lesson-plan";
import type { StateStage } from "../../domain/lesson-state";
import type { TextbookStructure } from "../../domain/textbook-structure";
import { teacherTimeZone } from "../access/settings";
import type { Database } from "../db/client";
import { lesson, lessonPlan, lessonState, libraryMaterial, student, textbook, textbookFile, textbookLessonTasks, textbookPage, textbookVideoAccess } from "../db/schema";
import { dropMedia, lockedSet, type Tx } from "./textbooks";

type PlannedLesson = { firstName: string; startsAt: Date };

/**
 * This teacher's lessons still to hold, until an hour after their end, whose
 * plan, draft or lesson going on has a stage `uses` picks: the lesson mode
 * keeps its own stages, which a plan changed since does not follow.
 */
async function lessonsPlanning(tx: Tx, teacherId: string, uses: (stage: PlanStage | StateStage) => boolean, now: Date): Promise<PlannedLesson[]> {
  const rows = await tx
    .select({ firstName: student.firstName, startsAt: lesson.startsAt, plan: lessonPlan.plan, draft: lessonPlan.draft, state: lessonState.state })
    .from(lesson)
    .leftJoin(lessonPlan, eq(lessonPlan.lessonId, lesson.id))
    .leftJoin(lessonState, eq(lessonState.lessonId, lesson.id))
    .innerJoin(student, and(eq(student.id, lesson.studentId), isNull(student.deletedAt)))
    .where(
      and(
        eq(lesson.teacherId, teacherId),
        eq(lesson.status, "scheduled"),
        sql`${lesson.startsAt} + ${lesson.durationMinutes} * interval '1 minute' + interval '1 hour' > ${now.toISOString()}`,
      ),
    )
    .orderBy(asc(lesson.startsAt), asc(student.firstName));
  return rows.filter((r) => [r.plan, r.draft, r.state].some((p) => ((p as { stages?: (PlanStage | StateStage)[] } | null)?.stages ?? []).some(uses)));
}

/** «в плане уроков: Маша, 26 декабря; Даша, 28 декабря»: the lessons as a refusal names them. */
const inPlans = (lessons: PlannedLesson[], timeZone: string) =>
  `в плане ${lessons.length === 1 ? "урока" : "уроков"}: ${lessons.map((l) => `${l.firstName}, ${dayMonthIn(l.startsAt, timeZone)}`).join("; ")}`;

/**
 * «Удалить учебник» (#463): the set with its files, pages, structure and task
 * bank, or the message why it is refused. Its games stay in the library
 * without the link, and the answers to its videos stay with their lessons.
 * The blobs are left to the cleanup of unreferenced ones. False when it is
 * not this teacher's set.
 */
export async function deleteTextbook(db: Database, teacherId: string, textbookId: string, now: Date = new Date()): Promise<true | false | { error: string }> {
  const timeZone = await teacherTimeZone(db, teacherId);
  return db.transaction(async (tx) => {
    // Locked first: a student given the set meanwhile is seen below, or finds it gone.
    const own = await lockedSet(tx, teacherId, textbookId);
    if (!own) return false;
    // The files too, as dropBook does: a rendering still writing its pages finds the book gone.
    const files = await tx.select({ id: textbookFile.id }).from(textbookFile).where(eq(textbookFile.textbookId, textbookId)).for("update");
    const fileIds = files.map((f) => f.id);

    const students = await tx
      .select({ firstName: student.firstName })
      .from(student)
      .where(and(eq(student.textbookId, textbookId), isNull(student.deletedAt)))
      .orderBy(asc(student.firstName));
    const lessonIds = new Set(((own.structure as TextbookStructure | null)?.units ?? []).flatMap((u) => u.lessons.map((l) => l.id)));
    const planned = await lessonsPlanning(
      tx,
      teacherId,
      (s) => (s.type === "book" && lessonIds.has(s.lessonId)) || (s.type === "textbook_video" && fileIds.includes(s.fileId)),
      now,
    );
    const uses = [
      ...(students.length > 0 ? [`выбран у ${students.length === 1 ? "ученика" : "учеников"}: ${students.map((s) => s.firstName).join(", ")}`] : []),
      ...(planned.length > 0 ? [inPlans(planned, timeZone)] : []),
    ];
    if (uses.length > 0) return { error: `Учебник используется — ${uses.join("; ")}` };

    // A deleted student's row may still name the set.
    await tx.update(student).set({ textbookId: null, passedLessonId: null }).where(eq(student.textbookId, textbookId));
    await tx.update(libraryMaterial).set({ textbookId: null, textbookLessonId: null }).where(eq(libraryMaterial.textbookId, textbookId));
    if (fileIds.length > 0) {
      await tx.delete(textbookVideoAccess).where(inArray(textbookVideoAccess.fileId, fileIds));
      await tx.delete(textbookPage).where(inArray(textbookPage.fileId, fileIds));
    }
    await tx.delete(textbookLessonTasks).where(eq(textbookLessonTasks.textbookId, textbookId));
    await tx.delete(textbookFile).where(eq(textbookFile.textbookId, textbookId));
    await tx.delete(textbook).where(eq(textbook.id, textbookId));
    return true;
  });
}

/**
 * «Убрать» of a video (#462): off the set and its lessons as a track is, and
 * closed to the students it was opened to, or the message why it is refused —
 * the plan of a lesson still to hold has it. The answers given under it stay
 * with their lessons. False when it is not a video of this teacher's set.
 */
export async function removeVideo(db: Database, teacherId: string, textbookId: string, videoId: string, now: Date = new Date()): Promise<boolean | { error: string }> {
  const timeZone = await teacherTimeZone(db, teacherId);
  return db.transaction(async (tx) => {
    // Locked first: a plan being saved holds the student's set, so it is seen below or finds the video gone.
    const own = await lockedSet(tx, teacherId, textbookId);
    if (!own) return false;
    const [video] = await tx
      .select({ name: textbookFile.name })
      .from(textbookFile)
      .where(and(eq(textbookFile.id, videoId), eq(textbookFile.textbookId, textbookId), eq(textbookFile.kind, "video")));
    if (!video) return false;
    const planned = await lessonsPlanning(tx, teacherId, (s) => s.type === "textbook_video" && s.fileId === videoId, now);
    if (planned.length > 0) return { error: `Видео «${video.name}» стоит ${inPlans(planned, timeZone)}` };
    await tx.delete(textbookVideoAccess).where(eq(textbookVideoAccess.fileId, videoId));
    return dropMedia(tx, own, "video", videoId);
  });
}
