// Acceptance for #494: two lessons of the book in one meeting. In the
// preparation «Добавить урок учебника» adds the lesson after the plan's last
// one, not the first of the book. «Завершить урок» opens with every book lesson
// of the plan; each can be changed or taken off, and «Добавить пройденный
// урок» adds another. The history, «Прошлый урок» and the vocabulary have all
// of them, and the next preparation proposes the lesson after the furthest one
// covered. A lesson there was no time for is taken off the form: its words are
// not added, and it is the one proposed next.
//
// A lesson with one book lesson is lesson-finish.spec.ts (#154).
//
// The teacher starts signed in (sessions.setup.ts). The textbook and the words
// are synthetic, made here.
import { type APIRequestContext, expect, type Page, test as base } from "@playwright/test";
import { TEACHER_SESSION } from "./sessions";

// The assistant's client has no teacher session: a context made here would otherwise inherit hers from test.use.
const NO_SESSION = { cookies: [], origins: [] };

const test = base.extend<{ assistant: APIRequestContext }>({
  assistant: async ({ playwright, baseURL }, use) => {
    const context = await playwright.request.newContext({ baseURL, storageState: NO_SESSION });
    await use(context);
    await context.dispose();
  },
});

test.use({ storageState: TEACHER_SESSION });

const DAY = 86_400_000;
const BOOK = "Demo Two Lessons Book";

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

function control(page: Page, name: string) {
  return page.getByRole("link", { name, exact: true }).or(page.getByRole("button", { name, exact: true }));
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

async function agentCall(request: APIRequestContext, token: string, procedure: string, input: unknown) {
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const response = await request.post(`/api/trpc/${procedure}`, { headers, data: JSON.stringify(input) });
  return response.status();
}

/** The assistant's token, from «Ассистент». */
async function createToken(page: Page): Promise<string> {
  await page.goto("/teacher/assistant");
  await control(page, "Создать токен").click();
  const tokenField = page.getByLabel("Токен ассистента");
  await expect(tokenField).not.toHaveValue("");
  return tokenField.inputValue();
}

/** A set of a ten-page Student's Book with a confirmed unit of five lessons, all but the first with words. */
async function textbook(page: Page, assistant: APIRequestContext, token: string) {
  await page.goto("/teacher/library/textbooks/new");
  await page.getByLabel("Название").fill(BOOK);
  await page.getByLabel("Уровень").selectOption("A2");
  await page.getByLabel("Student's Book (PDF)").setInputFiles({ name: "students-book.pdf", mimeType: "application/pdf", buffer: pdf(10) });
  await page.getByRole("button", { name: "Загрузить", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: BOOK })).toBeVisible();
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("region", { name: "Student's Book" }).getByText("Готов", { exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  const textbookId = page.url().split("/").at(-1)!;
  const structure = {
    units: [
      {
        title: "Unit 1",
        lessons: [
          { title: "1.1", pages: { students_book: { from: 1, to: 2 } }, tracks: [], words: [] },
          { title: "1.2", pages: { students_book: { from: 3, to: 4 } }, tracks: [], words: ["lantern", "pebble"] },
          { title: "1.3", pages: { students_book: { from: 5, to: 6 } }, tracks: [], words: ["kettle"] },
          { title: "1.4", pages: { students_book: { from: 7, to: 8 } }, tracks: [], words: ["willow"] },
          { title: "1.5", pages: { students_book: { from: 9, to: 10 } }, tracks: [], words: ["anchor"] },
        ],
      },
    ],
  };
  expect(await agentCall(assistant, token, "agent.saveTextbookStructure", { textbookId, structure })).toBe(200);
  await page.reload();
  await page.getByRole("region", { name: "Структура" }).getByRole("button", { name: "Подтвердить", exact: true }).click();
  await expect(page.getByRole("region", { name: "Структура" })).toContainText("Подтверждена");
}

/** «+ Урок» for this many days ahead. */
async function addLesson(page: Page, firstName: string, days: number, time: string) {
  await page.goto("/teacher/schedule");
  await control(page, "+ Урок").click();
  await page.getByLabel("Ученик").selectOption({ label: firstName });
  await page.getByLabel("Дата").fill(isoDate(new Date(Date.now() + days * DAY)));
  await page.getByLabel("Время", { exact: true }).fill(time);
  await page.getByRole("button", { name: "Сохранить урок", exact: true }).click();
  await expect(control(page, "+ Урок")).toBeVisible();
}

/** A student on the textbook with 1.1 passed and lessons in one, six and twelve days. Returns the card's address. */
async function studentOnBook(page: Page, firstName: string) {
  await page.goto("/teacher/students");
  await control(page, "Новый ученик").click();
  await page.getByLabel("Имя").fill(firstName);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { level: 1, name: firstName })).toBeVisible();
  const card = page.url();
  const block = page.getByRole("region", { name: "Учебник ученика" });
  await block.getByLabel("Учебник").selectOption({ label: BOOK });
  await block.getByLabel("Пройденный урок").selectOption({ label: "Unit 1 · 1.1" });
  await block.getByRole("button", { name: "Сохранить учебник", exact: true }).click();
  await expect(block.getByText("Сохранено")).toBeVisible();
  for (const days of [1, 6, 12]) await addLesson(page, firstName, days, "13:00");
  return card;
}

/** The preparation of the student's nearest upcoming lesson. */
async function openPreparation(page: Page, firstName: string) {
  await page.goto("/teacher/prep");
  await page.getByRole("list", { name: "Предстоящие уроки" }).getByRole("listitem").filter({ hasText: firstName }).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/teacher\/prep\/[0-9a-f-]{36}$/);
}

const stages = (page: Page) => page.getByRole("list", { name: "План урока" }).getByRole("listitem");

/** The preparation proposes `first`; «Добавить урок учебника» adds `second`, the next one in the book. Saves the plan. */
async function planTwo(page: Page, firstName: string, first: string, second: string) {
  await openPreparation(page, firstName);
  await expect(stages(page)).toHaveCount(1);
  await expect(stages(page).first()).toContainText(`Student's Book: ${first}`);
  await control(page, "Добавить урок учебника").click();
  await expect(stages(page)).toHaveCount(2);
  await expect(stages(page).nth(1)).toContainText(`Student's Book: ${second}`);
  await control(page, "Сохранить план").click();
  await expect(page.getByText("План сохранён")).toBeVisible();
}

/** «Запустить урок», then «Завершить урок» on the panel: the form. */
async function openFinish(page: Page) {
  const opened = page.context().waitForEvent("page");
  await control(page, "Запустить урок").click();
  const stage = await opened;
  await expect(stage.getByRole("tablist", { name: "Этапы урока" }).getByRole("tab")).toHaveCount(2);
  await control(page, "Завершить урок").click();
  const form = page.getByRole("dialog", { name: "Завершить урок" });
  await expect(form).toBeVisible();
  return form;
}

test("a meeting covers two lessons of the book: the history, the vocabulary and the next preparation count both", async ({ page, assistant }) => {
  const token = await createToken(page);
  await textbook(page, assistant, token);
  const card = await studentOnBook(page, "Мирослава");
  const vocabulary = page.getByRole("region", { name: "Словарь" }).getByRole("listitem");
  const latest = page.getByRole("region", { name: "История уроков" }).getByRole("listitem").first();

  // The plan has 1.2 and 1.3, and the form opens with both.
  await planTwo(page, "Мирослава", "1.2", "1.3");
  let form = await openFinish(page);
  const covered = (n: number) => form.getByRole("combobox", { name: n === 1 ? "Пройденный урок учебника" : `Пройденный урок учебника ${n}`, exact: true });
  await expect(covered(1).locator("option:checked")).toHaveText("Unit 1 · 1.2");
  await expect(covered(2).locator("option:checked")).toHaveText("Unit 1 · 1.3");

  // Another one is added after them and taken off again.
  await form.getByRole("button", { name: "Добавить пройденный урок", exact: true }).click();
  await expect(covered(3).locator("option:checked")).toHaveText("Unit 1 · 1.4");
  await form.getByRole("button", { name: "Убрать урок 3", exact: true }).click();
  await expect(covered(3)).toHaveCount(0);
  await form.getByRole("button", { name: "Завершить урок", exact: true }).click();

  // The card: both lessons in the history, the words of both in the vocabulary.
  await expect(page).toHaveURL(card);
  await expect(latest).toContainText("проведён");
  await expect(latest).toContainText("Unit 1 · 1.2");
  await expect(latest).toContainText("Unit 1 · 1.3");
  for (const word of ["lantern", "pebble", "kettle"]) await expect(vocabulary.filter({ hasText: word })).toHaveCount(1);
  await expect(vocabulary.filter({ hasText: "willow" })).toHaveCount(0);

  // The next preparation goes on from 1.4 and names both lessons of this one.
  await planTwo(page, "Мирослава", "1.4", "1.5");
  const previous = page.getByRole("region", { name: "Прошлый урок" });
  await expect(previous).toContainText("Unit 1 · 1.2");
  await expect(previous).toContainText("Unit 1 · 1.3");

  // No time for 1.5: taken off the form, it is not covered.
  form = await openFinish(page);
  await expect(covered(2).locator("option:checked")).toHaveText("Unit 1 · 1.5");
  await form.getByRole("button", { name: "Убрать урок 2", exact: true }).click();
  await expect(covered(2)).toHaveCount(0);
  await expect(covered(1).locator("option:checked")).toHaveText("Unit 1 · 1.4");
  await form.getByRole("button", { name: "Завершить урок", exact: true }).click();
  await expect(page).toHaveURL(card);
  await expect(latest).toContainText("Unit 1 · 1.4");
  await expect(latest).not.toContainText("1.5");
  await expect(vocabulary.filter({ hasText: "willow" })).toHaveCount(1);
  await expect(vocabulary.filter({ hasText: "anchor" })).toHaveCount(0);

  // So 1.5 is proposed next.
  await openPreparation(page, "Мирослава");
  await expect(stages(page).first()).toContainText("Student's Book: 1.5");
});
