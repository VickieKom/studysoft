// Who uses a textbook set, and deleting one nobody uses (#463). A set is in
// use while a student has it chosen or the plan of a lesson still to hold —
// approved or the assistant's draft — has a stage from it. Past lessons do not
// hold it: they keep their book lesson, note and words, written on them, and
// a stage from the set reads «удалён» (product owner, 2026-12-22).
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { dayMonthIn } from "../../domain/schedule";
import type { LessonPlan, PlanStage } from "../../domain/lesson-plan";
import type { TextbookStructure } from "../../domain/textbook-structure";
import { teacherTimeZone } from "../access/settings";
import type { Database } from "../db/client";
import { lesson, lessonPlan, libraryMaterial, student, textbook, textbookFile, textbookLessonTasks, textbookPage, textbookVideoAccess } from "../db/schema";
import type { Tx } from "./textbooks";

type PlannedLesson = { firstName: string; startsAt: Date };

/** This teacher's lessons still to hold, until an hour after their end, whose plan or draft has a stage `uses` picks. */
async function lessonsPlanning(tx: Tx, teacherId: string, uses: (stage: PlanStage) => boolean, now: Date): Promise<PlannedLesson[]> {
  const rows = await tx
    .select({ firstName: student.firstName, startsAt: lesson.startsAt, plan: lessonPlan.plan, draft: lessonPlan.draft })
    .from(lesson)
    .innerJoin(lessonPlan, eq(lessonPlan.lessonId, lesson.id))
    .innerJoin(student, and(eq(student.id, lesson.studentId), isNull(student.deletedAt)))
    .where(
      and(
        eq(lesson.teacherId, teacherId),
        eq(lesson.status, "scheduled"),
        sql`${lesson.startsAt} + ${lesson.durationMinutes} * interval '1 minute' + interval '1 hour' > ${now.toISOString()}`,
      ),
    )
    .orderBy(asc(lesson.startsAt), asc(student.firstName));
  return rows.filter((r) => [r.plan, r.draft].some((p) => ((p as LessonPlan | null)?.stages ?? []).some(uses)));
}

/** «Маша, 26 декабря; Даша, 28 декабря»: the lessons as a refusal names them. */
const named = (lessons: PlannedLesson[], timeZone: string) => lessons.map((l) => `${l.firstName}, ${dayMonthIn(l.startsAt, timeZone)}`).join("; ");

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
    const [own] = await tx
      .select({ structure: textbook.structure })
      .from(textbook)
      .where(and(eq(textbook.id, textbookId), eq(textbook.teacherId, teacherId)))
      .for("update");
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
      ...(planned.length > 0 ? [`в плане ${planned.length === 1 ? "урока" : "уроков"}: ${named(planned, timeZone)}`] : []),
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
