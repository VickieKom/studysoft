// Acceptance for #460: the files of a textbook set are managed in «Файлы», at
// the top of the textbook's page. Tracks are added to a set in as many goes as
// the teacher needs, from any folder; a track the set already has by name is
// skipped; an upload that breaks off keeps the tracks already sent. «Убрать»
// takes a track off: the lessons that use it are named first, and it leaves
// them at once, the rest of the structure unchanged (product owner,
// 2026-12-22). A book's pages and the tracks are folded until opened.
//
// The teacher starts signed in (sessions.setup.ts). The files are synthetic,
// made here: pages that say their number, tracks of silence.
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

const BOOK = "Demo Textbook Files";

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

const track = (name: string) => ({ name: `${name}.mp3`, mimeType: "audio/mpeg", buffer: mp3() });

const files = (page: Page) => page.getByRole("region", { name: "Файлы", exact: true });
const outline = (page: Page) => page.getByRole("region", { name: "Структура" });

/** The names in the set's list of tracks, once unfolded, in order. */
async function expectTracks(page: Page, names: string[]) {
  await page.goto(`/teacher/library/textbooks/${textbookId}`);
  await files(page).getByText("Показать треки").click();
  const items = files(page).getByRole("list", { name: "Треки", exact: true }).getByRole("listitem");
  await expect(items).toHaveCount(names.length);
  for (const [i, name] of names.entries()) await expect(items.nth(i)).toContainText(name);
}

async function addTracks(page: Page, names: string[]) {
  await files(page).getByLabel("Файлы треков").setInputFiles(names.map(track));
  await files(page).getByRole("button", { name: "Добавить треки", exact: true }).click();
}

let textbookId: string;

test("tracks are added to a set in two goes and stand in order; the structure stays", async ({ page, assistant }) => {
  const token = await assistantToken(page);
  await page.goto("/teacher/library/textbooks/new");
  await page.getByLabel("Название").fill(BOOK);
  await page.getByLabel("Уровень").selectOption("A2");
  await page.getByLabel("Student's Book (PDF)").setInputFiles({ name: "students-book.pdf", mimeType: "application/pdf", buffer: pdf(4) });
  await page.getByLabel("Треки").setInputFiles([track("1-02")]);
  await page.getByRole("button", { name: "Загрузить", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: BOOK })).toBeVisible();
  textbookId = page.url().split("/").at(-1)!;

  const book = files(page).getByRole("region", { name: "Student's Book", exact: true });
  await expect(async () => {
    await page.reload();
    await expect(book.getByText("Готов", { exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  // The pages are folded until the teacher opens them.
  await expect(book.getByRole("img")).toHaveCount(0);
  await book.getByText("Показать страницы").click();
  await expect(book.getByRole("img", { name: /^Страница \d+$/ })).toHaveCount(4);

  const structure = {
    units: [
      {
        title: "Unit 1",
        lessons: [
          { title: "1.1", pages: { students_book: { from: 1, to: 2 } }, tracks: ["1-02"], words: [] },
          { title: "1.2", pages: { students_book: { from: 3, to: 4 } }, tracks: [], words: [] },
        ],
      },
    ],
  };
  expect((await agentCall(assistant, token, "agent.saveTextbookStructure", { textbookId, structure })).status).toBe(200);
  await page.reload();
  await outline(page).getByRole("button", { name: "Подтвердить", exact: true }).click();
  await expect(outline(page)).toContainText("Подтверждена");

  await addTracks(page, ["2-01", "1-01"]);
  await expect(files(page).getByRole("status")).toContainText("Добавлено: 2");
  await addTracks(page, ["1-10"]);
  await expect(files(page).getByRole("status")).toContainText("Добавлено: 1");
  await expectTracks(page, ["1-01", "1-02", "1-10", "2-01"]);
  await expect(outline(page)).toContainText("Подтверждена");
  await outline(page).getByRole("link", { name: "1.1", exact: true }).click();
  await expect(page.getByRole("list", { name: "Треки" })).toContainText("1-02");
});

test("a track the set already has is skipped, and the teacher sees how many were", async ({ page }) => {
  await page.goto(`/teacher/library/textbooks/${textbookId}`);
  await addTracks(page, ["1-10", "2-02", "2-03"]);
  await expect(files(page).getByRole("status")).toContainText("Добавлено: 2");
  await expect(files(page).getByRole("status")).toContainText("Уже есть: 1");
  await expectTracks(page, ["1-01", "1-02", "1-10", "2-01", "2-02", "2-03"]);
});

test("an upload that breaks off keeps what was sent; the same files again add only the rest", async ({ page }) => {
  await page.goto(`/teacher/library/textbooks/${textbookId}`);
  let sent = 0;
  await page.route("**/api/files/textbooks?kind=track", (route) => (++sent === 1 ? route.continue() : route.abort()));
  await addTracks(page, ["3-01", "3-02"]);
  await expect(files(page).getByRole("alert")).toContainText("3-02");
  await page.unroute("**/api/files/textbooks?kind=track");
  await expectTracks(page, ["1-01", "1-02", "1-10", "2-01", "2-02", "2-03", "3-01"]);

  await addTracks(page, ["3-01", "3-02"]);
  await expect(files(page).getByRole("status")).toContainText("Добавлено: 1");
  await expect(files(page).getByRole("status")).toContainText("Уже есть: 1");
  await expectTracks(page, ["1-01", "1-02", "1-10", "2-01", "2-02", "2-03", "3-01", "3-02"]);
});

test("«Убрать» names the lessons of a track, then takes it off the set and off them", async ({ page }) => {
  await page.goto(`/teacher/library/textbooks/${textbookId}`);
  await files(page).getByText("Показать треки").click();
  const item = files(page).getByRole("list", { name: "Треки", exact: true }).getByRole("listitem").filter({ hasText: "1-02" });
  const address = new URL((await item.locator("audio").getAttribute("src"))!, page.url()).toString();
  expect((await page.request.get(address)).status()).toBe(200);

  // Declined, nothing changes.
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("1-02");
    expect(dialog.message()).toContain("1.1");
    void dialog.dismiss();
  });
  await item.getByRole("button", { name: "Убрать", exact: true }).click();
  await expect(item).toHaveCount(1);

  page.once("dialog", (dialog) => void dialog.accept());
  await item.getByRole("button", { name: "Убрать", exact: true }).click();
  await expect(item).toHaveCount(0);
  expect((await page.request.get(address)).status()).toBe(404);
  await expectTracks(page, ["1-01", "1-10", "2-01", "2-02", "2-03", "3-01", "3-02"]);

  await expect(outline(page)).toContainText("Подтверждена");
  await outline(page).getByRole("link", { name: "1.1", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "1.1" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Student's Book", exact: true }).getByRole("img", { name: /^Страница \d+$/ })).toHaveCount(2);
  await expect(page.getByRole("list", { name: "Треки" })).toHaveCount(0);
});
