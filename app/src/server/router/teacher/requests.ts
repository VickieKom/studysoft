import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { todayIn } from "../../../domain/homework";
import {
  DECLINE_REASONS,
  MAX_DECLINE_COMMENT_LENGTH,
  MAX_REQUEST_CONTACT_LENGTH,
  MAX_REQUEST_NAME_LENGTH,
  MAX_OFFER_PRICE,
  MAX_OFFER_TEXT_LENGTH,
  MAX_PARENT_CONTACT_LENGTH,
  MAX_REQUEST_SCHOOL_YEAR_LENGTH,
  OFFER_STATUSES,
  OPEN_STAGES,
  REQUEST_SOURCES,
  REQUEST_STAGES,
} from "../../../domain/requests";
import { offerContentSchema } from "../../../domain/offer";
import { FUNNEL_STEPS } from "../../../domain/funnel-metrics";
import { requestMetrics } from "../../crm/metrics";
import { becomeStudent, offerSettings, requestOffer, saveOffer, saveOfferSettings, sendOffer, setOfferStatus } from "../../crm/offers";
import { teacherTimeZone } from "../../access/settings";
import { briefTemplate, requestBrief, saveBriefTemplate, saveRequestBrief } from "../../crm/brief";
import { bookIntro, createRequest, deleteRequest, findRequest, introGames, listRequests, moveRequest, saveIntroOutcome } from "../../crm/requests";
import { dateIn, DURATIONS, timeIn } from "../../../domain/schedule";
import { formatPastDate } from "../../../domain/homework";
import { LEVELS } from "../../../domain/student";
import { briefAnswersSchema, briefTemplateSchema, convenientTimeSchema } from "../../../domain/brief";
import { router, teacherProcedure } from "../core/trpc";

// «Привлечение клиентов» (#337): the teacher's requests by stage. Teacher
// only; a request of another teacher is the same NOT_FOUND as a missing one.

const notFound = () => new TRPCError({ code: "NOT_FOUND" });
/** Trimmed; empty for none. */
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .transform((value) => value.trim() || null);

const request = z
  .object({
    id: z.uuid(),
    firstName: z.string(),
    age: z.number().int().nullable(),
    schoolYear: z.string().nullable(),
    contact: z.string().nullable(),
    source: z.enum(REQUEST_SOURCES),
    requestedOn: z.iso.date(),
    stage: z.enum(REQUEST_STAGES),
    declineReason: z.enum(DECLINE_REASONS).nullable(),
    declineComment: z.string().nullable(),
    introLevel: z.enum(LEVELS).nullable(),
    introNotes: z.string().nullable(),
  })
  .strict();

const offer = z
  .object({
    noticed: z.string().nullable(),
    level: z.enum(LEVELS).nullable(),
    plan: z.string().nullable(),
    price: z.number().int().nullable(),
    priceNote: z.string().nullable(),
    slots: z.array(z.string()),
    status: z.enum(OFFER_STATUSES),
    saved: z.boolean(),
  })
  .strict();
const offerSettingsOutput = z.object({ price: z.number().int().nullable(), priceNote: z.string().nullable(), parentContact: z.string().nullable() }).strict();
/** Refused after «Отказ» or «Стал учеником». */
const closed = () => new TRPCError({ code: "CONFLICT", message: "Заявка закрыта: после отказа или «Стал учеником» оффер не меняется" });

const stepCount = z.object({ step: z.enum(FUNNEL_STEPS), count: z.number().int(), conversion: z.number().int().nullable() }).strict();

/** «Итог вводного»: the notes, at most this long. */
const MAX_INTRO_NOTES_LENGTH = 5_000;
const ok = z.object({ ok: z.literal(true) }).strict();

export const requestsRouter = router({
  /** The requests that are not deleted, and today in the teacher's time zone for «Новая заявка». */
  list: teacherProcedure
    .output(z.object({ requests: z.array(request), today: z.iso.date() }).strict())
    .query(async ({ ctx }) => ({
      requests: await listRequests(ctx.db, ctx.teacherId),
      today: todayIn(await teacherTimeZone(ctx.db, ctx.teacherId)),
    })),

  /** «Новая заявка»: the child's first name and the source are required. */
  create: teacherProcedure
    .input(
      z.object({
        firstName: z.string().trim().min(1, "Укажите имя ребёнка").max(MAX_REQUEST_NAME_LENGTH),
        age: z.number().int().min(1).max(99).nullable(),
        schoolYear: optionalText(MAX_REQUEST_SCHOOL_YEAR_LENGTH),
        contact: optionalText(MAX_REQUEST_CONTACT_LENGTH),
        source: z.enum(REQUEST_SOURCES),
        requestedOn: z.iso.date(),
      }),
    )
    .output(z.object({ id: z.uuid() }).strict())
    .mutation(({ ctx, input }) => createRequest(ctx.db, ctx.teacherId, input)),

  /** To any stage; «Отказ» with a reason and an optional comment, which any other stage clears. */
  move: teacherProcedure
    .input(
      z.discriminatedUnion("stage", [
        z.object({ id: z.uuid(), stage: z.enum(OPEN_STAGES) }),
        z.object({ id: z.uuid(), stage: z.literal("declined"), reason: z.enum(DECLINE_REASONS), comment: optionalText(MAX_DECLINE_COMMENT_LENGTH) }),
      ]),
    )
    .output(z.object({ ok: z.literal(true) }).strict())
    .mutation(async ({ ctx, input }) => {
      const { id, ...move } = input;
      if (!(await moveRequest(ctx.db, ctx.teacherId, id.toLowerCase(), move))) throw notFound();
      return { ok: true as const };
    }),

  /** One request for its page (#339). */
  get: teacherProcedure
    .input(z.object({ id: z.uuid() }))
    .output(request)
    .query(async ({ ctx, input }) => {
      const found = await findRequest(ctx.db, ctx.teacherId, input.id.toLowerCase());
      if (!found) throw notFound();
      return found;
    }),

  /** «Бриф вводного» in «Настройки» (#339): her questions, or the platform's starting set. */
  briefTemplate: teacherProcedure.output(briefTemplateSchema).query(({ ctx }) => briefTemplate(ctx.db, ctx.teacherId)),

  /** Saves the template whole; briefs already filled in keep their own questions. */
  saveBriefTemplate: teacherProcedure
    .input(z.object({ questions: briefTemplateSchema }))
    .output(z.object({ ok: z.literal(true) }).strict())
    .mutation(async ({ ctx, input }) => {
      if (new Set(input.questions.map((q) => q.id)).size !== input.questions.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Вопросы повторяются" });
      await saveBriefTemplate(ctx.db, ctx.teacherId, input.questions);
      return { ok: true as const };
    }),

  /** «Бриф» on a request (#339): as saved, or the template's questions before the first save. */
  brief: teacherProcedure
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ questions: briefTemplateSchema, answers: briefAnswersSchema, convenientTime: convenientTimeSchema, saved: z.boolean() }).strict())
    .query(async ({ ctx, input }) => {
      const brief = await requestBrief(ctx.db, ctx.teacherId, input.id.toLowerCase());
      if (!brief) throw notFound();
      return brief;
    }),

  /** Saves the brief as the teacher fills it in; the first save keeps the questions her page showed. */
  saveBrief: teacherProcedure
    .input(z.object({ id: z.uuid(), questions: briefTemplateSchema, answers: briefAnswersSchema, convenientTime: convenientTimeSchema }))
    .output(z.object({ ok: z.literal(true) }).strict())
    .mutation(async ({ ctx, input }) => {
      const { id, ...brief } = input;
      const result = await saveRequestBrief(ctx.db, ctx.teacherId, id.toLowerCase(), brief);
      if (result === "not_found") throw notFound();
      if (result === "invalid") throw new TRPCError({ code: "BAD_REQUEST", message: "Бриф не совпадает с вопросами. Обновите страницу" });
      return { ok: true as const };
    }),

  /** «Записать на вводный» (#338): a free intro lesson at the teacher's date and time; the request is «Вводный записан». */
  bookIntro: teacherProcedure
    .input(
      z.object({
        id: z.uuid(),
        date: z.iso.date(),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        durationMinutes: z.number().int().refine((m) => (DURATIONS as readonly number[]).includes(m)),
      }),
    )
    .output(ok)
    .mutation(async ({ ctx, input }) => {
      const { id, ...intro } = input;
      const booked = await bookIntro(ctx.db, ctx.teacherId, id.toLowerCase(), intro);
      if (!booked) throw notFound();
      if (booked !== "booked") {
        if (booked.refused === "stage") throw new TRPCError({ code: "CONFLICT", message: "Записать на вводный можно только заявку на стадии «Заявка»" });
        const zone = await teacherTimeZone(ctx.db, ctx.teacherId);
        throw new TRPCError({
          code: "CONFLICT",
          message: `Вводный уже записан на ${formatPastDate(dateIn(booked.startsAt, zone))}, ${timeIn(booked.startsAt, zone)}. Чтобы перенести, отмените его в расписании и запишите снова`,
        });
      }
      return { ok: true as const };
    }),

  /** «Итог вводного» (#338): the CEFR level and the notes; empty notes for none. */
  saveIntroOutcome: teacherProcedure
    .input(z.object({ id: z.uuid(), level: z.enum(LEVELS).nullable(), notes: optionalText(MAX_INTRO_NOTES_LENGTH) }))
    .output(ok)
    .mutation(async ({ ctx, input }) => {
      const { id, ...outcome } = input;
      if (!(await saveIntroOutcome(ctx.db, ctx.teacherId, id.toLowerCase(), outcome))) throw notFound();
      return { ok: true as const };
    }),

  /** «Игры на вводном» (#338): the results of the games played on the intro's stage. */
  introGames: teacherProcedure
    .input(z.object({ id: z.uuid() }))
    .output(
      z.array(
        z
          .object({
            id: z.uuid(),
            title: z.string(),
            playedAt: z.date(),
            answers: z.array(z.object({ task: z.string(), answer: z.string(), correct: z.boolean() }).strict()),
          })
          .strict(),
      ),
    )
    .query(async ({ ctx, input }) => {
      const games = await introGames(ctx.db, ctx.teacherId, input.id.toLowerCase());
      if (!games) throw notFound();
      return games;
    }),

  /** «Оффер» in «Настройки» (#340): the price, the note on fixing it, the contact for parents. */
  offerSettings: teacherProcedure.output(offerSettingsOutput).query(({ ctx }) => offerSettings(ctx.db, ctx.teacherId)),

  saveOfferSettings: teacherProcedure
    .input(
      z.object({
        price: z.number().int().min(0).max(MAX_OFFER_PRICE).nullable(),
        priceNote: optionalText(MAX_OFFER_TEXT_LENGTH),
        parentContact: optionalText(MAX_PARENT_CONTACT_LENGTH),
      }),
    )
    .output(ok)
    .mutation(async ({ ctx, input }) => {
      await saveOfferSettings(ctx.db, ctx.teacherId, input);
      return { ok: true as const };
    }),

  /** «Оффер» on a request (#340): as saved, or what «Настройки» and the intro give before the first save. */
  offer: teacherProcedure
    .input(z.object({ id: z.uuid() }))
    .output(offer)
    .query(async ({ ctx, input }) => {
      const found = await requestOffer(ctx.db, ctx.teacherId, input.id.toLowerCase());
      if (!found) throw notFound();
      return found;
    }),

  saveOffer: teacherProcedure
    .input(offerContentSchema.extend({ id: z.uuid() }))
    .output(ok)
    .mutation(async ({ ctx, input }) => {
      const { id, ...content } = input;
      const result = await saveOffer(ctx.db, ctx.teacherId, id.toLowerCase(), content);
      if (result === "not_found") throw notFound();
      if (result === "closed") throw closed();
      return { ok: true as const };
    }),

  /** «Ссылка на оффер» and «Текст для мессенджера»: both at once; either copy sends the offer. */
  sendOffer: teacherProcedure
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ url: z.url(), text: z.string() }).strict())
    .mutation(async ({ ctx, input }) => {
      const result = await sendOffer(ctx.db, ctx.teacherId, input.id.toLowerCase());
      if (result === "not_found") throw notFound();
      if (result === "closed") throw closed();
      if (result === "unsaved") throw new TRPCError({ code: "CONFLICT", message: "Сначала сохраните оффер" });
      return result;
    }),

  /** «Статус оффера»: «отправлен», «принят» or «отказ», as the teacher hears from the family. */
  setOfferStatus: teacherProcedure
    .input(z.object({ id: z.uuid(), status: z.enum(["sent", "accepted", "declined"]) }))
    .output(ok)
    .mutation(async ({ ctx, input }) => {
      if (!(await setOfferStatus(ctx.db, ctx.teacherId, input.id.toLowerCase(), input.status))) throw notFound();
      return { ok: true as const };
    }),

  /** «Стал учеником»: the card, filled in from the request and its brief; at any stage but «Отказ». */
  becomeStudent: teacherProcedure
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ studentId: z.uuid() }).strict())
    .mutation(async ({ ctx, input }) => {
      const result = await becomeStudent(ctx.db, ctx.teacherId, input.id.toLowerCase());
      if (result === "not_found") throw notFound();
      if (result === "declined") throw new TRPCError({ code: "CONFLICT", message: "Заявка в отказе: сначала верните её на другой этап" });
      if (result === "done") throw new TRPCError({ code: "CONFLICT", message: "Ребёнок уже стал учеником" });
      return result;
    }),

  /** «Метрики» (#341) for a period of request dates, both ends included; payments made in the same period. */
  metrics: teacherProcedure
    .input(z.object({ from: z.iso.date(), to: z.iso.date() }).refine((p) => p.from <= p.to, { message: "«С» не позже «По»" }))
    .output(
      z
        .object({
          funnel: z.array(stepCount),
          bySource: z.array(z.object({ source: z.enum(REQUEST_SOURCES), funnel: z.array(stepCount) }).strict()),
          declines: z.array(z.object({ reason: z.enum(DECLINE_REASONS), count: z.number().int() }).strict()),
          payments: z.array(z.object({ source: z.enum(REQUEST_SOURCES).nullable(), currency: z.string(), amountMinor: z.number().int() }).strict()),
        })
        .strict(),
    )
    .query(({ ctx, input }) => requestMetrics(ctx.db, ctx.teacherId, input)),

  /** «Удалить заявку»: everything personal is erased; an anonymous count stays for the metrics. */
  remove: teacherProcedure
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ ok: z.literal(true) }).strict())
    .mutation(async ({ ctx, input }) => {
      if (!(await deleteRequest(ctx.db, ctx.teacherId, input.id.toLowerCase()))) throw notFound();
      return { ok: true as const };
    }),
});
