// Acceptance for #461 (with #444): every book of a textbook set — the
// student's book, the workbook, the teacher's book — is added, replaced and
// taken off in «Файлы». «Заменить» keeps the structure and shows what no
// longer fits; «Убрать» names the lessons that have the book's pages, then
// takes its pages off them; a set's only book cannot be taken off (product
// owner, 2026-12-22). A range in a book that failed to render can still be
// cleared in the structure's editor.
//
// The teacher starts signed in (sessions.setup.ts). The books are synthetic,
// made here: pages that say their number.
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
// Each scenario goes on with the set the first one makes.
test.describe.configure({ mode: "serial" });

const BOOK = "Demo Textbook Books";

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

async function assistantToken(page: Page) {
  await page.goto("/teacher/assistant");
  await control(page, "Создать токен").click();
  const token = page.getByLabel("Токен ассистента");
  await expect(token).not.toHaveValue("");
  return token.inputValue();
}

async function agentCall(request: APIRequestContext, token: string, procedure: string, input: unknown, query = false) {
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const response = query
    ? await request.get(`/api/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers })
    : await request.post(`/api/trpc/${procedure}`, { headers, data: JSON.stringify(input) });
  return { status: response.status(), body: await response.json() };
}

const book = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const outline = (page: Page) => page.getByRole("region", { name: "Структура" });
const file = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });
const open = (page: Page) => page.goto(`/teacher/library/textbooks/${textbookId}`);

/** Reloads the page until the book's status is the one named. */
async function status(page: Page, name: string, text: string) {
  await expect(async () => {
    await page.reload();
    await expect(book(page, name).getByText(text, { exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 60_000 });
}

/** The address of a book's page, as its image in «Файлы» has it. */
async function pageAddress(page: Page, name: string, number: number) {
  await book(page, name).getByText("Показать страницы").click();
  const src = await book(page, name).getByRole("img", { name: `Страница ${number}`, exact: true }).getAttribute("src");
  return new URL(src!, page.url()).toString();
}

let textbookId: string;

test("the student's book is replaced by a shorter one: the structure stays, and the lesson past its end is named", async ({ page, assistant }) => {
  const token = await assistantToken(page);
  await page.goto("/teacher/library/textbooks/new");
  await page.getByLabel("Название").fill(BOOK);
  await page.getByLabel("Уровень").selectOption("A2");
  await page.getByLabel("Student's Book (PDF)").setInputFiles(file("students-book.pdf", pdf(6)));
  await page.getByLabel("Workbook (PDF)").setInputFiles(file("workbook.pdf", pdf(4)));
  await page.getByRole("button", { name: "Загрузить", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: BOOK })).toBeVisible();
  textbookId = page.url().split("/").at(-1)!;
  await status(page, "Student's Book", "Готов");
  await status(page, "Workbook", "Готов");

  const structure = {
    units: [
      {
        title: "Unit 1",
        lessons: [
          { title: "1.1", pages: { students_book: { from: 1, to: 2 }, workbook: { from: 1, to: 2 } }, tracks: [], words: [] },
          { title: "1.2", pages: { students_book: { from: 5, to: 6 } }, tracks: [], words: [] },
        ],
      },
    ],
  };
  expect((await agentCall(assistant, token, "agent.saveTextbookStructure", { textbookId, structure })).status).toBe(200);
  await page.reload();
  await outline(page).getByRole("button", { name: "Подтвердить", exact: true }).click();
  await expect(outline(page)).toContainText("Подтверждена");

  const oldPage = await pageAddress(page, "Student's Book", 2);
  expect((await page.request.get(oldPage)).status()).toBe(200);
  await book(page, "Student's Book").getByLabel("Новый Student's Book (PDF)").setInputFiles(file("students-book-2.pdf", pdf(4)));
  await book(page, "Student's Book").getByRole("button", { name: "Заменить", exact: true }).click();
  await expect.poll(async () => (await page.request.get(oldPage)).status(), { timeout: 30_000 }).toBe(404);
  await status(page, "Student's Book", "Готов");
  await expect(outline(page)).toContainText("Подтверждена");
  await expect(outline(page)).toContainText("юнит 1, урок 2: в Student's Book 4 страниц, а урок доходит до 6");
  await expect(outline(page)).not.toContainText("урок 1:");
});

test("«Убрать» names the lessons of the workbook, then takes it off the set and off them", async ({ page }) => {
  await open(page);
  const address = await pageAddress(page, "Workbook", 1);
  const remove = book(page, "Workbook").getByRole("button", { name: "Убрать", exact: true });

  // Declined, nothing changes. Only the lessons with its pages are named.
  let message = "";
  page.once("dialog", (dialog) => {
    message = dialog.message();
    void dialog.dismiss();
  });
  await remove.click();
  expect(message).toContain("Убрать Workbook?");
  expect(message).toContain("1.1");
  expect(message).not.toContain("1.2");
  expect((await page.request.get(address)).status()).toBe(200);

  page.once("dialog", (dialog) => void dialog.accept());
  await remove.click();
  await expect(book(page, "Workbook")).toHaveCount(0);
  expect((await page.request.get(address)).status()).toBe(404);
  await expect(outline(page)).toContainText("Подтверждена");
  await expect(outline(page)).not.toContainText("Workbook");
  await outline(page).getByRole("link", { name: "1.1", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "1.1" })).toBeVisible();
  await expect(book(page, "Student's Book").getByRole("img", { name: /^Страница \d+$/ })).toHaveCount(2);
  await expect(book(page, "Workbook")).toHaveCount(0);
});

test("the only book of a set can be replaced but not taken off; a workbook is added to the set", async ({ page }) => {
  await open(page);
  await expect(book(page, "Student's Book").getByRole("button", { name: "Заменить", exact: true })).toBeVisible();
  await expect(book(page, "Student's Book").getByRole("button", { name: "Убрать", exact: true })).toHaveCount(0);

  await page.getByLabel("Workbook (PDF)").setInputFiles(file("workbook.pdf", pdf(3)));
  await control(page, "Добавить Workbook").click();
  await expect(book(page, "Workbook")).toBeVisible();
  await status(page, "Workbook", "Готов");
  await book(page, "Workbook").getByText("Показать страницы").click();
  await expect(book(page, "Workbook").getByRole("img", { name: /^Страница \d+$/ })).toHaveCount(3);
  await expect(book(page, "Student's Book").getByRole("button", { name: "Убрать", exact: true })).toBeVisible();
});

test("the pages of a book that failed to render can be cleared in the editor, and the structure is saved (#444)", async ({ page }) => {
  await open(page);
  const lesson = (n: number) => outline(page).getByRole("group", { name: "Юнит 1", exact: true }).getByRole("group", { name: `Урок ${n}`, exact: true });
  await outline(page).getByRole("button", { name: "Изменить", exact: true }).click();
  await lesson(1).getByLabel("Workbook с").fill("1");
  await lesson(1).getByLabel("Workbook по").fill("2");
  await lesson(2).getByLabel("Student's Book с").fill("3");
  await lesson(2).getByLabel("Student's Book по").fill("4");
  await outline(page).getByRole("button", { name: "Подтвердить", exact: true }).click();
  await expect(outline(page).getByRole("button", { name: "Изменить", exact: true })).toBeVisible();
  await expect(outline(page).getByRole("alert")).toHaveCount(0);

  await book(page, "Workbook").getByLabel("Новый Workbook (PDF)").setInputFiles(file("broken.pdf", Buffer.from("%PDF-1.4\nnot a book at all\n")));
  // Reloaded before the file is saved, the page would break off the upload (#446).
  const replaced = page.waitForResponse((response) => response.url().includes("teacher.textbooks.replaceBook"), { timeout: 30_000 });
  await book(page, "Workbook").getByRole("button", { name: "Заменить", exact: true }).click();
  await replaced;
  await status(page, "Workbook", "Не получилось");
  await outline(page).getByRole("button", { name: "Изменить", exact: true }).click();
  await expect(lesson(1).getByLabel("Workbook с")).toHaveValue("1");
  await expect(lesson(2).getByLabel("Workbook с")).toHaveCount(0);
  await lesson(1).getByLabel("Workbook с").fill("");
  await lesson(1).getByLabel("Workbook по").fill("");
  await outline(page).getByRole("button", { name: "Подтвердить", exact: true }).click();
  await expect(outline(page).getByRole("button", { name: "Изменить", exact: true })).toBeVisible();
  await expect(outline(page).getByRole("alert")).toHaveCount(0);
  await expect(outline(page)).toContainText("Подтверждена");
});
