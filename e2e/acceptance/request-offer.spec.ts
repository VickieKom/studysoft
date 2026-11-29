// Acceptance for #340: the offer for the parent, and «Стал учеником». After
// the intro the teacher writes «Оффер» on the request: what she noticed, the
// level, the plan, the price with the note that it is fixed for half a year,
// and the slots she proposes, written by hand; beside it she sees the
// family's «Удобное время» from the brief. The price, the note and the
// teacher's contact for parents come from «Оффер» in «Настройки», set once,
// and can be changed in a given offer (product owner, 2026-11-29); its button
// is «Сохранить оффер», apart from the page's own «Сохранить».
// «Ссылка на оффер» opens a page for the parent without sign-in that shows
// the offer only, never the brief or the notes; the parent only reads it and
// writes to the teacher with «Написать» (product owner, 2026-11-29).
// «Текст для мессенджера» copies the offer as text. Copying either marks the
// offer «отправлен» and moves the request to «Оффер отправлен». What is
// copied is the offer on the screen: an edit not yet saved is saved first.
// «Стал учеником» is there at any stage but «Отказ», with or without an offer
// (product owner, 2026-11-29): it opens a new student card filled in from the
// request and its brief — the name, the age, the school year, the parent's
// contact, the level; «Интересы ребёнка» → «Интересы», «Цели» and «Главная
// метрика» → «Цель семьи», «Боли» and «Проблемы в школе» → «Пробелы», the
// whole brief with «Удобное время» and the intro's notes → a note; status
// «Занимается». When neither the offer nor the intro has a level, «Стал
// учеником» asks for it first (product owner, 2026-11-29). The request moves
// to «Стал учеником», and the offer's link
// stops opening, as it does after «Отказ». That no procedure of the offer's
// page returns the brief or the notes is pinned by an integration test.
//
// The teacher starts signed in (sessions.setup.ts); her time zone is set to
// Moscow. Names, contacts and texts are synthetic.
import {
  type Browser,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { TEACHER_SESSION } from "./sessions";

test.use({
  storageState: TEACHER_SESSION,
  permissions: ["clipboard-read", "clipboard-write"],
});
// The request of one scenario is used by the next ones.
test.describe.configure({ mode: "serial" });

// A parent's browser has no teacher session: contexts made here would otherwise inherit hers from test.use.
const NO_SESSION = { cookies: [], origins: [] };
const DAY = 86_400_000;
const LINK_GONE = "Ссылка больше не действует";
const FIXED = "Цена закрепляется за вами на полгода";
const CONTACT = "https://t.me/demo_teacher";

function control(page: Page, name: string) {
  return page
    .getByRole("link", { name, exact: true })
    .or(page.getByRole("button", { name, exact: true }));
}

/** Noon in Moscow this many days from today. */
function moscowDate(days: number): Date {
  const iso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
  }).format(new Date(Date.now() + days * DAY));
  return new Date(`${iso}T12:00:00Z`);
}

/** How the week names a day: «вторник, 17 ноября». */
const dayLabel = (date: Date) =>
  date.toLocaleDateString("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

async function openSettings(page: Page) {
  await page.goto("/teacher/students");
  await control(page, "Настройки").click();
}

async function setTeacherTimeZone(page: Page, label: string) {
  await openSettings(page);
  await page.getByLabel("Часовой пояс").selectOption({ label });
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByText("Сохранено")).toBeVisible();
}

async function openSection(page: Page) {
  await page.goto("/teacher/students");
  await control(page, "Привлечение клиентов").click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Привлечение клиентов" }),
  ).toBeVisible();
}

function stage(page: Page, name: string): Locator {
  return page.getByRole("region", { name, exact: true });
}

function request(page: Page, firstName: string): Locator {
  return page.getByRole("listitem").filter({ hasText: firstName });
}

async function expectStage(page: Page, firstName: string, name: string) {
  await openSection(page);
  await expect(
    stage(page, name).getByRole("listitem").filter({ hasText: firstName }),
  ).toHaveCount(1);
}

/** A new request from Avito with the age, the school year and the parent's contact, under «Заявка». */
async function newRequest(page: Page, firstName: string) {
  await openSection(page);
  await control(page, "Новая заявка").click();
  await page.getByLabel("Имя ребёнка").fill(firstName);
  await page.getByLabel("Возраст").fill("9");
  await page.getByLabel("Класс").fill("3");
  await page.getByLabel("Контакт родителя").fill("+7 900 000-00-40");
  await page.getByLabel("Источник").selectOption({ label: "Авито" });
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(
    stage(page, "Заявка").getByRole("listitem").filter({ hasText: firstName }),
  ).toHaveCount(1);
}

async function openRequest(page: Page, firstName: string) {
  await openSection(page);
  await request(page, firstName).getByRole("link", { name: "Открыть" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: firstName }),
  ).toBeVisible();
}

/** Opens «Расписание» on the week that shows this date. */
async function openWeekWith(page: Page, date: Date): Promise<Locator> {
  await page.goto("/teacher/students");
  await control(page, "Расписание").click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Расписание" }),
  ).toBeVisible();
  const step = date < moscowDate(0) ? "Предыдущая неделя" : "Следующая неделя";
  const day = page.getByRole("region", { name: dayLabel(date) });
  for (let i = 0; i < 6 && !(await day.isVisible()); i++) {
    const shown = await page
      .getByRole("region")
      .first()
      .getAttribute("aria-label");
    await page.getByRole("button", { name: step, exact: true }).click();
    await expect(page.getByRole("region").first()).not.toHaveAttribute(
      "aria-label",
      shown ?? "",
    );
  }
  await expect(day).toBeVisible();
  return day;
}

/** An intro yesterday, marked «Проведён», with «Итог вводного»: A1 and a note. */
async function heldIntro(page: Page, firstName: string) {
  const yesterday = moscowDate(-1);
  await openRequest(page, firstName);
  await control(page, "Записать на вводный").click();
  await page.getByLabel("Дата").fill(isoDate(yesterday));
  await page.getByLabel("Время", { exact: true }).fill("10:00");
  await page.getByRole("button", { name: "Записать", exact: true }).click();
  await expect(page.getByText("Вводный записан")).toBeVisible();

  const day = await openWeekWith(page, yesterday);
  await day.getByRole("button", { name: new RegExp(firstName) }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Проведён", { exact: true }).check();
  await dialog
    .getByRole("button", { name: "Сохранить отметку", exact: true })
    .click();
  await expect(dialog).toBeHidden();

  await openRequest(page, firstName);
  const outcome = page.getByRole("region", { name: "Итог вводного" });
  await outcome.getByLabel("Уровень").selectOption({ label: "A1" });
  await outcome
    .getByLabel("Заметки")
    .fill("Хорошо понимает на слух, стесняется отвечать");
  await outcome.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(outcome.getByText("Сохранено")).toBeVisible();
}

/** The brief on the open request: a note to each question of the starting set and «Удобное время». */
async function fillBrief(page: Page) {
  const brief = page.getByRole("region", { name: "Бриф" });
  const notes: Record<string, string> = {
    Цели: "Говорить без страха",
    "Главная метрика": "Отвечает на уроке",
    Боли: "Боится ошибиться",
    "Проблемы в школе": "Путает времена",
    "Интересы ребёнка": "Динозавры и комиксы",
  };
  for (const [name, note] of Object.entries(notes)) {
    await brief
      .getByRole("group", { name, exact: true })
      .getByLabel("Заметка")
      .fill(note);
  }
  const time = brief.getByRole("group", { name: "Удобное время", exact: true });
  await time.getByRole("checkbox", { name: "Вт" }).check();
  await time.getByLabel("С", { exact: true }).fill("16:00");
  await time.getByLabel("До", { exact: true }).fill("19:00");
  await time
    .getByRole("button", { name: "Добавить промежуток", exact: true })
    .click();
  await expect(time).toContainText("16:00–19:00");
  await expect(brief.getByText("Сохранено")).toBeVisible();
}

/** Clicks a copy control and returns what landed on the clipboard. */
async function copy(page: Page, control: Locator): Promise<string> {
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await control.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .not.toBe("");
  return page.evaluate(() => navigator.clipboard.readText());
}

async function openAsParent(browser: Browser, link: string): Promise<Page> {
  const page = await (
    await browser.newContext({ storageState: NO_SESSION })
  ).newPage();
  await page.goto(link);
  return page;
}

let offerLink = "";

test.beforeAll(async ({ browser }) => {
  const page = await (
    await browser.newContext({ storageState: TEACHER_SESSION })
  ).newPage();
  await setTeacherTimeZone(page, "Москва");
  await page.context().close();
});

test("«Оффер» in «Настройки» keeps the price, the note on fixing it and the contact for parents", async ({
  page,
}) => {
  await openSettings(page);
  const offer = page.getByRole("region", { name: "Оффер" });
  await offer.getByLabel("Цена занятия").fill("1000");
  await offer.getByLabel("Про фиксацию цены").fill(FIXED);
  await offer.getByLabel("Контакт для родителей").fill(CONTACT);
  await offer
    .getByRole("button", { name: "Сохранить оффер", exact: true })
    .click();
  await expect(offer.getByText("Сохранено")).toBeVisible();

  await openSettings(page);
  const kept = page.getByRole("region", { name: "Оффер" });
  await expect(kept.getByLabel("Цена занятия")).toHaveValue("1000");
  await expect(kept.getByLabel("Про фиксацию цены")).toHaveValue(FIXED);
  await expect(kept.getByLabel("Контакт для родителей")).toHaveValue(CONTACT);
});

test("after the intro the teacher writes the offer with two slots, seeing the family's convenient time beside it", async ({
  page,
}) => {
  await newRequest(page, "Офферная");
  await heldIntro(page, "Офферная");
  await fillBrief(page);

  const offer = page.getByRole("region", { name: "Оффер" });
  // The level is the intro's; the price and the note come from «Настройки».
  await expect(offer.getByLabel("Уровень")).toHaveValue("A1");
  await expect(offer.getByLabel("Цена занятия")).toHaveValue("1000");
  await expect(offer.getByLabel("Про фиксацию цены")).toHaveValue(FIXED);
  const family = offer.getByRole("group", { name: "Удобное время семьи" });
  await expect(family).toContainText("Вт");
  await expect(family).toContainText("16:00–19:00");

  await offer
    .getByLabel("Что я заметила")
    .fill("Хорошо понимает на слух, нужно больше говорить");
  await offer
    .getByLabel("План")
    .fill("Два занятия в неделю, говорение через игры");
  for (const slot of ["вторник 17:00", "четверг 17:00"]) {
    await offer.getByLabel("Новый слот").fill(slot);
    await offer
      .getByRole("button", { name: "Добавить слот", exact: true })
      .click();
    await expect(offer).toContainText(slot);
  }
  await offer
    .getByRole("button", { name: "Сохранить оффер", exact: true })
    .click();
  await expect(offer.getByText("Сохранено")).toBeVisible();

  await openRequest(page, "Офферная");
  const kept = page.getByRole("region", { name: "Оффер" });
  await expect(kept.getByLabel("План")).toHaveValue(
    "Два занятия в неделю, говорение через игры",
  );
  await expect(kept).toContainText("вторник 17:00");
  await expect(kept).toContainText("четверг 17:00");
});

test("«Ссылка на оффер» opens the offer for the parent without sign-in, with no brief and no notes; the request is «Оффер отправлен»", async ({
  page,
  browser,
}) => {
  await openRequest(page, "Офферная");
  const offer = page.getByRole("region", { name: "Оффер" });
  offerLink = await copy(page, control(page, "Ссылка на оффер"));
  expect(offerLink).toMatch(/#.+/);
  await expect(offer).toContainText("отправлен");
  await expectStage(page, "Офферная", "Оффер отправлен");

  const parent = await openAsParent(browser, offerLink);
  const main = parent.getByRole("main");
  await expect(main).toContainText("Офферная");
  await expect(main).toContainText(
    "Хорошо понимает на слух, нужно больше говорить",
  );
  await expect(main).toContainText("A1");
  await expect(main).toContainText(
    "Два занятия в неделю, говорение через игры",
  );
  await expect(main).toContainText("1000");
  await expect(main).toContainText(FIXED);
  await expect(main).toContainText("вторник 17:00");
  await expect(main).toContainText("четверг 17:00");
  await expect(
    parent.getByRole("link", { name: "Написать", exact: true }),
  ).toHaveAttribute("href", CONTACT);
  // Read only, and nothing of the brief or of the intro's notes.
  await expect(parent.locator("form, input, textarea, select")).toHaveCount(0);
  for (const hidden of [
    "Говорить без страха",
    "Боится ошибиться",
    "Динозавры и комиксы",
    "16:00–19:00",
    "стесняется отвечать",
    "+7 900 000-00-40",
  ]) {
    await expect(main).not.toContainText(hidden);
  }
  await expect.poll(() => parent.url()).not.toContain("#");
  await parent.context().close();
});

test("«Текст для мессенджера» copies the offer as text", async ({ page }) => {
  await openRequest(page, "Офферная");
  const text = await copy(page, control(page, "Текст для мессенджера"));
  for (const part of [
    "Хорошо понимает на слух, нужно больше говорить",
    "A1",
    "Два занятия в неделю, говорение через игры",
    "1000",
    FIXED,
    "вторник 17:00",
    "четверг 17:00",
  ]) {
    expect(text).toContain(part);
  }
  expect(text).not.toContain("Боится ошибиться");
  expect(text).not.toContain("стесняется отвечать");
});

test("a copy right after an edit, without «Сохранить оффер», sends the offer as it is on the screen", async ({
  page,
}) => {
  await openRequest(page, "Офферная");
  const offer = page.getByRole("region", { name: "Оффер" });
  await offer.getByLabel("Цена занятия").fill("1200");
  const text = await copy(page, control(page, "Текст для мессенджера"));
  expect(text).toContain("1200");
  expect(text).not.toContain("1000");

  await openRequest(page, "Офферная");
  await expect(
    page.getByRole("region", { name: "Оффер" }).getByLabel("Цена занятия"),
  ).toHaveValue("1200");
});

test("«Стал учеником» opens a card filled in from the request and the brief; the request is «Стал учеником» and the offer's link no longer opens", async ({
  page,
  browser,
}) => {
  await openRequest(page, "Офферная");
  await control(page, "Стал учеником").click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Офферная" }),
  ).toBeVisible();
  const card = page.getByRole("main");
  for (const value of [
    "9",
    "3",
    "+7 900 000-00-40",
    "A1",
    "Динозавры и комиксы",
    "Занимается",
  ]) {
    await expect(card.getByText(value, { exact: true }).first()).toBeVisible();
  }
  await expect(
    page.getByRole("region", { name: "Цель и показатель" }),
  ).toContainText("Говорить без страха");
  await expect(
    page.getByRole("region", { name: "Цель и показатель" }),
  ).toContainText("Отвечает на уроке");
  await expect(card).toContainText("Боится ошибиться");
  await expect(card).toContainText("Путает времена");
  // The whole brief and the intro's notes are a note on the card.
  const note = card.getByRole("listitem").filter({ hasText: "Удобное время" });
  await expect(note).toContainText("16:00–19:00");
  await expect(note).toContainText(
    "Хорошо понимает на слух, стесняется отвечать",
  );

  await expectStage(page, "Офферная", "Стал учеником");
  const parent = await openAsParent(browser, offerLink);
  await expect(parent.getByText(LINK_GONE)).toBeVisible();
  await expect(parent.getByRole("main")).not.toContainText(
    "Два занятия в неделю",
  );
  await parent.context().close();
});

test("«Стал учеником» works without an offer, straight from «Заявка»", async ({
  page,
}) => {
  await newRequest(page, "Сразуученица");
  await openRequest(page, "Сразуученица");
  // No offer and no intro: the level is asked for, never made up.
  const become = page.getByRole("group", { name: "Стал учеником" });
  await expect(control(page, "Стал учеником")).toBeDisabled();
  await become.getByLabel("Уровень").selectOption({ label: "A2" });
  await control(page, "Стал учеником").click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Сразуученица" }),
  ).toBeVisible();
  const card = page.getByRole("main");
  await expect(
    card.getByText("Занимается", { exact: true }).first(),
  ).toBeVisible();
  await expect(card.getByText("A2", { exact: true }).first()).toBeVisible();
  await expectStage(page, "Сразуученица", "Стал учеником");
});

test("«Отказ» closes the offer's link, and a declined request has no «Стал учеником»", async ({
  page,
  browser,
}) => {
  await newRequest(page, "Отказная");
  await openRequest(page, "Отказная");
  const offer = page.getByRole("region", { name: "Оффер" });
  await offer.getByLabel("План").fill("Одно занятие в неделю");
  await offer
    .getByRole("button", { name: "Сохранить оффер", exact: true })
    .click();
  await expect(offer.getByText("Сохранено")).toBeVisible();
  const link = await copy(page, control(page, "Ссылка на оффер"));
  const before = await openAsParent(browser, link);
  await expect(before.getByRole("main")).toContainText("Одно занятие в неделю");
  await before.context().close();

  await openSection(page);
  await request(page, "Отказная")
    .getByLabel("Этап")
    .selectOption({ label: "Отказ" });
  const decline = page.getByRole("dialog", { name: "Отказ" });
  await decline.getByLabel("Причина").selectOption({ label: "Дорого" });
  await decline.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(
    stage(page, "Отказ").getByRole("listitem").filter({ hasText: "Отказная" }),
  ).toHaveCount(1);

  const after = await openAsParent(browser, link);
  await expect(after.getByText(LINK_GONE)).toBeVisible();
  await after.context().close();
  await openRequest(page, "Отказная");
  await expect(control(page, "Стал учеником")).toHaveCount(0);
});
