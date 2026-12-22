// Acceptance for #463: «Удалить учебник» on a textbook's page. A set nobody
// uses goes with its files, structure and task bank, once the teacher
// confirms. A set a student has, or an upcoming lesson's plan uses, is
// refused with the student and the lesson named. A past lesson does not hold
// the set: it keeps its book lesson and its note (product owner, 2026-12-22).
//
// The past lesson is yesterday's, held in the lesson mode, as in
// lesson-prep-previous-lesson.spec.ts, whose helpers these follow; that file
// is not touched. The teacher starts signed in (sessions.setup.ts); her time
// zone and the student's are Moscow. The textbooks and the note are
// synthetic, made here.
import { type APIRequestContext, expect, type Locator, type Page, test as base } from "@playwright/test";
import { TEACHER_SESSION } from "./sessions";

const NO_SESSION = { cookies: [], origins: [] };

const test = base.extend<{ assistant: APIRequestContext }>({
  assistant: async ({ playwright, baseURL }, use) => {
    const context = await playwright.request.newContext({ baseURL, storageState: NO_SESSION });
    await use(context);
    await context.dispose();
  },
});

test.use({ storageState: TEACHER_SESSION, permissions: ["clipboard-read", "clipboard-write"] });
// One token per teacher and her time zone are shared with other scenario files.
test.describe.configure({ mode: "serial" });

const DAY = 86_400_000;
const BOOK = "Demo Deleted Book";
const OTHER_BOOK = "Demo Kept Book";
const NAME = "Меняет учебник";
const PANEL_NOTE = "Mixed up was and were, repeat next time";
const HINT = "В Телемосте покажите окно «Экран для ученика» и включите звук";

/** A PDF of `pages` pages, each saying its number. */
function pdf(pages: number): Buffer {
  const objects: string[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  const font = 3 + pages * 2;
  for (let i = 0; i < pages; i++) {
    const content = `BT /F1 48 Tf 72 700 Td (Page ${i + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

/** About a second of MP3 silence. */
function mp3(): Buffer {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0xc4]);
  return Buffer.concat(Array.from({ length: 40 }, () => frame));
}

function control(page: Page, name: string) {
  return page.getByRole("link", { name, exact: true }).or(page.getByRole("button", { name, exact: true }));
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/** A date without the weekday: «27 ноября». */
const dayMonth = (date: Date) => date.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });

/** How the week names a day: «вторник, 17 ноября». */
const dayLabel = (date: Date) =>
  date.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** A calendar date in Moscow, `days` from today. */
function moscowDate(days: number): Date {
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(new Date(Date.now() + days * DAY));
  return new Date(`${iso}T12:00:00Z`);
}

async function agentCall(request: APIRequestContext, token: string, procedure: string, input: unknown) {
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const response = await request.post(`/api/trpc/${procedure}`, { headers, data: JSON.stringify(input) });
  return response.status();
}

async function createToken(page: Page): Promise<string> {
  await page.goto("/teacher/assistant");
  await control(page, "Создать токен").click();
  const tokenField = page.getByLabel("Токен ассистента");
  await expect(tokenField).not.toHaveValue("");
  return tokenField.inputValue();
}

async function setTeacherTimeZone(page: Page, label: string) {
  await page.goto("/teacher/students");
  await control(page, "Настройки").click();
  await page.getByLabel("Часовой пояс").selectOption({ label });
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByText("Сохранено")).toBeVisible();
}

/** Uploads a set of a Student's Book and a track; waits for the pages; returns its id. */
async function uploadSet(page: Page, title: string, pages: number): Promise<string> {
  await page.goto("/teacher/library/textbooks/new");
  await page.getByLabel("Название").fill(title);
  await page.getByLabel("Уровень").selectOption("A2");
  await page.getByLabel("Student's Book (PDF)").setInputFiles({ name: "students-book.pdf", mimeType: "application/pdf", buffer: pdf(pages) });
  await page.getByLabel("Треки").setInputFiles([{ name: "1-01.mp3", mimeType: "audio/mpeg", buffer: mp3() }]);
  await page.getByRole("button", { name: "Загрузить", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("region", { name: "Student's Book" }).getByText("Готов", { exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  return page.url().split("/").at(-1)!;
}

/** A set of a six-page Student's Book with a confirmed unit: 1.1, 1.2 and 1.3. */
async function textbook(page: Page, assistant: APIRequestContext, token: string): Promise<string> {
  const textbookId = await uploadSet(page, BOOK, 6);
  const structure = {
    units: [
      {
        title: "Unit 1",
        lessons: [
          { title: "1.1", pages: { students_book: { from: 1, to: 2 } }, tracks: [], words: [] },
          { title: "1.2", pages: { students_book: { from: 3, to: 4 } }, tracks: [], words: [] },
          { title: "1.3", pages: { students_book: { from: 5, to: 6 } }, tracks: [], words: [] },
        ],
      },
    ],
  };
  expect(await agentCall(assistant, token, "agent.saveTextbookStructure", { textbookId, structure })).toBe(200);
  await page.reload();
  await page.getByRole("region", { name: "Структура" }).getByRole("button", { name: "Подтвердить", exact: true }).click();
  await expect(page.getByRole("region", { name: "Структура" })).toContainText("Подтверждена");
  return textbookId;
}

async function createStudent(page: Page, firstName: string): Promise<string> {
  await page.goto("/teacher/students");
  await control(page, "Новый ученик").click();
  await page.getByLabel("Имя").fill(firstName);
  await page.getByLabel("Часовой пояс").selectOption({ label: "Москва" });
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { level: 1, name: firstName })).toBeVisible();
  const block = page.getByRole("region", { name: "Учебник ученика" });
  await block.getByLabel("Учебник").selectOption({ label: BOOK });
  await block.getByLabel("Пройденный урок").selectOption({ label: "Unit 1 · 1.1" });
  await block.getByRole("button", { name: "Сохранить учебник", exact: true }).click();
  await expect(block.getByText("Сохранено")).toBeVisible();
  return page.url().split("/").at(-1)!;
}

/** «+ Урок» on «Расписание» on that Moscow date at 10:00. */
async function addLesson(page: Page, firstName: string, date: Date) {
  await page.goto("/teacher/schedule");
  await control(page, "+ Урок").click();
  await page.getByLabel("Ученик").selectOption({ label: firstName });
  await page.getByLabel("Дата").fill(isoDate(date));
  await page.getByLabel("Время", { exact: true }).fill("10:00");
  await page.getByRole("button", { name: "Сохранить урок", exact: true }).click();
  await expect(control(page, "+ Урок")).toBeVisible();
}

/** Opens «Расписание» on the week that shows this date. */
async function openWeekWith(page: Page, date: Date): Promise<Locator> {
  await page.goto("/teacher/schedule");
  await expect(page.getByRole("heading", { level: 1, name: "Расписание" })).toBeVisible();
  const step = date < moscowDate(0) ? "Предыдущая неделя" : "Следующая неделя";
  const day = page.getByRole("region", { name: dayLabel(date) });
  for (let i = 0; i < 6 && !(await day.isVisible()); i++) {
    const shown = await page.getByRole("region").first().getAttribute("aria-label");
    await page.getByRole("button", { name: step, exact: true }).click();
    await expect(page.getByRole("region").first()).not.toHaveAttribute("aria-label", shown ?? "");
  }
  await expect(day).toBeVisible();
  return day;
}

async function openLesson(page: Page, date: Date, firstName: string) {
  const day = await openWeekWith(page, date);
  await day.getByRole("button", { name: new RegExp(firstName) }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return { day, dialog };
}

const stages = (page: Page) => page.getByRole("list", { name: "План урока" }).getByRole("listitem");

/** Opens the preparation of the student's nearest upcoming lesson. */
async function openPreparation(page: Page, firstName: string) {
  await page.goto("/teacher/prep");
  await page.getByRole("list", { name: "Предстоящие уроки" }).getByRole("listitem").filter({ hasText: firstName }).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/teacher\/prep\/[0-9a-f-]{36}$/);
}

/** Prepares the student's lesson on that date from its dialog, with the book lesson the platform proposes. */
async function prepare(page: Page, date: Date, firstName: string, bookLesson: string) {
  const { dialog } = await openLesson(page, date, firstName);
  await dialog.getByRole("link", { name: "Подготовка к уроку", exact: true }).click();
  await expect(page).toHaveURL(/\/teacher\/prep\/[0-9a-f-]{36}$/);
  await expect(stages(page).first()).toContainText(`Student's Book: ${bookLesson}`);
  await savePlan(page);
}

async function savePlan(page: Page) {
  await control(page, "Сохранить план").click();
  await expect(page.getByText("План сохранён")).toBeVisible();
}

/** Runs the prepared lesson: a note on the panel, then «Завершить урок» with the note the form proposes. */
async function holdLesson(page: Page) {
  const opened = page.context().waitForEvent("page");
  await control(page, "Запустить урок").click();
  const stage = await opened;
  await expect(stage.getByRole("tablist", { name: "Этапы урока" })).toBeVisible();
  await expect(page.getByText(HINT)).toBeVisible();

  await page.getByLabel("Заметка к уроку").fill(PANEL_NOTE);
  await expect(page.getByText("Заметка сохранена")).toBeVisible();
  await control(page, "Завершить урок").click();
  const form = page.getByRole("dialog", { name: "Завершить урок" });
  await expect(form.getByLabel("Заметка")).toHaveValue(PANEL_NOTE);
  await form.getByRole("button", { name: "Завершить урок", exact: true }).click();
  await expect(stage.getByText("Урок завершён")).toBeVisible();
  await stage.close();
}

test.beforeEach(async ({ page }) => {
  await setTeacherTimeZone(page, "Москва");
});

/** Presses «Удалить учебник» on the set's page and answers the confirmation; returns what it said. */
async function deleteSet(page: Page, textbookId: string, answer: "accept" | "dismiss"): Promise<string> {
  await page.goto(`/teacher/library/textbooks/${textbookId}`);
  let message = "";
  page.once("dialog", (dialog) => {
    message = dialog.message();
    void dialog[answer]();
  });
  await page.getByRole("button", { name: "Удалить учебник", exact: true }).click();
  return message;
}

/** The refusal on the set's page. Next announces the page in an alert of its own: this one names why. */
const refusal = (page: Page) => page.getByRole("alert").filter({ hasText: "Учебник используется" });

test("a set nobody uses is deleted once confirmed: it leaves the list, and its files are served no more", async ({ page }) => {
  const id = await uploadSet(page, OTHER_BOOK, 2);
  await page.getByRole("region", { name: "Student's Book", exact: true }).getByText("Показать страницы").click();
  await page.getByText("Показать треки").click();
  const addresses = [
    await page.getByRole("img", { name: "Страница 1", exact: true }).getAttribute("src"),
    await page.getByRole("list", { name: "Треки" }).locator("audio").getAttribute("src"),
  ].map((src) => new URL(src!, page.url()).toString());
  for (const address of addresses) expect((await page.request.get(address)).status()).toBe(200);

  const message = await deleteSet(page, id, "dismiss");
  expect(message).toContain(OTHER_BOOK);
  expect(message).toContain("файлы, разметка и банк заданий");
  for (const address of addresses) expect((await page.request.get(address)).status()).toBe(200);

  await deleteSet(page, id, "accept");
  await expect(page.getByRole("heading", { level: 1, name: "Учебники" })).toBeVisible();
  await expect(page.getByText(OTHER_BOOK)).toHaveCount(0);
  for (const address of addresses) expect((await page.request.get(address)).status()).toBe(404);
  expect((await page.goto(`/teacher/library/textbooks/${id}`))!.status()).toBe(404);
});

test("a set a student or an upcoming plan uses is refused with both named; freed, it is deleted, and the past lesson stays", async ({ page, assistant }) => {
  const token = await createToken(page);
  await uploadSet(page, OTHER_BOOK, 2);
  const id = await textbook(page, assistant, token);
  await createStudent(page, NAME);
  const student = page.url();
  const yesterday = moscowDate(-1);
  const next = moscowDate(8);
  await addLesson(page, NAME, yesterday);
  await addLesson(page, NAME, next);
  await prepare(page, yesterday, NAME, "1.2");
  await holdLesson(page);
  await prepare(page, next, NAME, "1.3");

  // The student has it, and the plan of the next lesson. The lesson held is not named.
  await deleteSet(page, id, "accept");
  await expect(refusal(page)).toContainText(`выбран у ученика: ${NAME}`);
  await expect(refusal(page)).toContainText(`в плане урока: ${NAME}, ${dayMonth(next)}`);
  await expect(refusal(page)).not.toContainText(dayMonth(yesterday));

  // Another set chosen: the plan still uses this one.
  await page.goto(student);
  const block = page.getByRole("region", { name: "Учебник ученика" });
  await block.getByLabel("Учебник").selectOption({ label: OTHER_BOOK });
  await block.getByRole("button", { name: "Сохранить учебник", exact: true }).click();
  await expect(block.getByText("Сохранено")).toBeVisible();
  await deleteSet(page, id, "accept");
  await expect(refusal(page)).toContainText(`в плане урока: ${NAME}, ${dayMonth(next)}`);
  await expect(refusal(page)).not.toContainText("выбран у ученика");

  // The stage off the plan: nothing uses the set.
  await openPreparation(page, NAME);
  await stages(page).first().getByRole("button", { name: "Убрать", exact: true }).click();
  await savePlan(page);
  await deleteSet(page, id, "accept");
  await expect(page.getByRole("heading", { level: 1, name: "Учебники" })).toBeVisible();
  await expect(page.getByText(BOOK)).toHaveCount(0);

  // The past lesson keeps its book lesson and its note.
  await openPreparation(page, NAME);
  const previous = page.getByRole("region", { name: "Прошлый урок" });
  await expect(previous).toContainText(dayMonth(yesterday));
  await expect(previous).toContainText("Unit 1 · 1.2");
  await expect(previous).toContainText("удалён");
  await expect(previous).toContainText(PANEL_NOTE);
});
