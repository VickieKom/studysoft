// The landing page at the root (#435): what the teacher writes in «Лендинг»
// and `/` shows. Shared by the editor, the page and the server validation.
// Lists are kept as the teacher typed them, one item per line; a block with
// nothing in it is not shown. The texts are the teacher's, never in the
// repository (AGENTS.md, rule 10).

export interface LandingItem {
  title: string;
  text: string;
}

export interface LandingContent {
  header: { name: string; tagline: string };
  first: { title: string; subtitle: string; slogan: string; trust: string; photo: string | null };
  method: { cards: LandingItem[] };
  about: { title: string; text: string; facts: string; photo: string | null };
  start: { steps: LandingItem[] };
  price: { amount: string; unit: string; recommendation: string; goals: string; included: string; fixed: string; hours: string };
  final: { title: string; text: string };
  footer: { telegram: string; instagram: string; email: string };
  policy: string;
}

export const EMPTY_LANDING: LandingContent = {
  header: { name: "", tagline: "" },
  first: { title: "", subtitle: "", slogan: "", trust: "", photo: null },
  method: { cards: [] },
  about: { title: "", text: "", facts: "", photo: null },
  start: { steps: [] },
  price: { amount: "", unit: "", recommendation: "", goals: "", included: "", fixed: "", hours: "" },
  final: { title: "", text: "" },
  footer: { telegram: "", instagram: "", email: "" },
  policy: "",
};

export const LANDING_LIMITS = {
  /** A title, a line, a link. */
  line: 300,
  /** A paragraph or a list. */
  text: 5_000,
  policy: 50_000,
  cards: 8,
  steps: 6,
} as const;

/** The photos a landing has; each one is a JPEG, PNG or WebP of at most this size. */
export const LANDING_PHOTOS = ["first", "about"] as const;
export type LandingPhoto = (typeof LANDING_PHOTOS)[number];
export const MAX_LANDING_PHOTO_BYTES = 5 * 1024 * 1024;

/** The one action of the page, always in the same words. */
export const LANDING_SIGN_UP = "Записаться на бесплатный пробный урок";

/** The non-empty lines of a list field. */
export function lines(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** The paragraphs of a text: separated by an empty line. */
export function paragraphs(value: string): string[] {
  return value
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

/** «Закрыть пробелы — к концу четверти»: the bold part and the rest, split at the first dash. */
export function goal(line: string): LandingItem {
  const at = line.search(/\s[—–-]\s/);
  return at < 0 ? { title: line, text: "" } : { title: line.slice(0, at).trim(), text: line.slice(at + 3).trim() };
}

const filled = (...values: (string | null)[]) => values.some((value) => value !== null && value.trim() !== "");
const items = (list: LandingItem[]) => list.filter((item) => filled(item.title, item.text));

/** What of a landing is shown: a block with nothing written in it is left out. The final call, with its button, is always there. */
export function shownBlocks(content: LandingContent) {
  return {
    first: filled(content.first.title, content.first.subtitle, content.first.slogan, content.first.trust, content.first.photo),
    method: items(content.method.cards).length > 0,
    about: filled(content.about.title, content.about.text, content.about.facts, content.about.photo),
    start: items(content.start.steps).length > 0,
    price: filled(...Object.values(content.price)),
  };
}

/** The cards or steps with something in them. */
export const filledItems = items;

/** Why «Опубликовать» refuses, or null. */
export function publishProblem(content: LandingContent): string | null {
  if (content.policy.trim() === "") return "Без текста политики обработки персональных данных опубликовать нельзя: заполните «Политика обработки данных»";
  if (content.first.title.trim() === "") return "Без заголовка первого экрана опубликовать нельзя";
  return null;
}
