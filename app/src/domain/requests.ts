// «Привлечение клиентов» (#337): values shared by the screens and the server
// validation. Plain data only.

/** Where a request came from. */
export const REQUEST_SOURCES = ["profi", "avito", "landing", "social", "other"] as const;
export type RequestSource = (typeof REQUEST_SOURCES)[number];
export const REQUEST_SOURCE_LABELS: Record<RequestSource, string> = {
  profi: "Профи.ру",
  avito: "Авито",
  landing: "Лендинг",
  social: "Соцсеть",
  other: "Другое",
};

/**
 * The stages a request moves through by hand, in their order, then «Отказ».
 * «Стал учеником» is not chosen by hand: its button makes the student's card
 * (#340), and the request stays there.
 */
export const OPEN_STAGES = ["request", "intro_booked", "intro_held", "offer_sent"] as const;
export const REQUEST_STAGES = [...OPEN_STAGES, "became_student", "declined"] as const;
export type RequestStage = (typeof REQUEST_STAGES)[number];
export const REQUEST_STAGE_LABELS: Record<RequestStage, string> = {
  request: "Заявка",
  intro_booked: "Вводный записан",
  intro_held: "Вводный проведён",
  offer_sent: "Оффер отправлен",
  became_student: "Стал учеником",
  declined: "Отказ",
};
/** The stages chosen by hand with «Этап». */
export const MOVABLE_STAGES = [...OPEN_STAGES, "declined"] as const;

/** The offer's status (#340): a draft until its link or text is copied; then the teacher sets it. */
export const OFFER_STATUSES = ["draft", "sent", "accepted", "declined"] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];
export const OFFER_STATUS_LABELS: Record<OfferStatus, string> = {
  draft: "черновик",
  sent: "отправлен",
  accepted: "принят",
  declined: "отказ",
};

export const MAX_OFFER_TEXT_LENGTH = 2_000;
export const MAX_OFFER_SLOT_LENGTH = 100;
export const MAX_OFFER_SLOTS = 10;
export const MAX_OFFER_PRICE = 1_000_000;
export const MAX_PARENT_CONTACT_LENGTH = 200;

/** Why a family said no, asked for by «Отказ». */
export const DECLINE_REASONS = ["expensive", "time", "other_teacher", "no_answer", "other"] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];
export const DECLINE_REASON_LABELS: Record<DeclineReason, string> = {
  expensive: "Дорого",
  time: "Не подошло время",
  other_teacher: "Выбрали другого",
  no_answer: "Не ответили",
  other: "Другое",
};

export const MAX_REQUEST_NAME_LENGTH = 100;
export const MAX_REQUEST_CONTACT_LENGTH = 200;
export const MAX_REQUEST_SCHOOL_YEAR_LENGTH = 20;
export const MAX_DECLINE_COMMENT_LENGTH = 500;
