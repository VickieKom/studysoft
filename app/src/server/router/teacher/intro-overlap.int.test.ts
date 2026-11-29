import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, dateIn } from "../../../domain/schedule";
import { closeDb } from "../../db/client";
import { seedTeachers, signedInHeaders } from "../../testing/requests";
import { createServerCaller } from "../index";

// «Записать на вводный» warns about a time taken by another lesson (#383), as
// the schedule does (#81): the intro's time is the teacher's — Bangkok here —
// and the busy student's lesson is in Moscow, four hours behind. It only
// warns: the booking still goes through. Names are synthetic.

const [teacherA, teacherB] = seedTeachers as [(typeof seedTeachers)[number], (typeof seedTeachers)[number]];
let teacher: ReturnType<typeof createServerCaller>;
let other: ReturnType<typeof createServerCaller>;
let zoneBefore: Parameters<ReturnType<typeof createServerCaller>["teacher"]["settings"]["save"]>[0]["timeZone"];

beforeAll(async () => {
  teacher = createServerCaller(await signedInHeaders(teacherA));
  other = createServerCaller(await signedInHeaders(teacherB));
  zoneBefore = (await teacher.teacher.settings.get()).timeZone as typeof zoneBefore;
  await teacher.teacher.settings.save({ timeZone: "Asia/Bangkok" });
});

afterAll(async () => {
  // The files after this one find the teacher's time zone as they left it.
  await teacher.teacher.settings.save({ timeZone: zoneBefore });
  await closeDb();
});

describe("an intro at a time taken by another lesson", () => {
  it("names the student whose lesson overlaps it in the teacher's time, and not one just before or after", async () => {
    const date = addDays(dateIn(new Date(), "Europe/Moscow"), 61); // a day no other file books
    const { id: busy } = await teacher.teacher.students.create({ firstName: "Занятая вводным", lastName: "", level: "A1", timeZone: "Europe/Moscow" });
    // 17:00 in Moscow is 21:00 in Bangkok.
    await teacher.teacher.schedule.addLesson({ studentId: busy, date, time: "17:00", durationMinutes: 60, intro: false });
    const { id } = await teacher.teacher.requests.create({ firstName: "Вводная поверх", age: null, schoolYear: "", contact: "", source: "avito", requestedOn: date });
    const at = { id, date, durationMinutes: 45 };

    expect(await teacher.teacher.requests.introOverlaps({ ...at, time: "21:30" })).toEqual({ names: ["Занятая вводным"] });
    expect(await teacher.teacher.requests.introOverlaps({ ...at, time: "20:30" })).toEqual({ names: ["Занятая вводным"] });
    // Ends when the lesson starts, or starts when it ends.
    expect(await teacher.teacher.requests.introOverlaps({ ...at, time: "20:15" })).toEqual({ names: [] });
    expect(await teacher.teacher.requests.introOverlaps({ ...at, time: "22:00" })).toEqual({ names: [] });
    // Taken in Moscow's 17:00, free in the teacher's.
    expect(await teacher.teacher.requests.introOverlaps({ ...at, time: "17:00" })).toEqual({ names: [] });

    // Only a warning: the intro is still booked at that time.
    await teacher.teacher.requests.bookIntro({ ...at, time: "21:30" });
    expect((await teacher.teacher.requests.get({ id })).stage).toBe("intro_booked");
  });

  it("is NOT_FOUND for another teacher's request", async () => {
    const date = addDays(dateIn(new Date(), "Europe/Moscow"), 10);
    const { id } = await teacher.teacher.requests.create({ firstName: "Чужая вводная", age: null, schoolYear: "", contact: "", source: "avito", requestedOn: date });
    await expect(other.teacher.requests.introOverlaps({ id, date, time: "10:00", durationMinutes: 45 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
