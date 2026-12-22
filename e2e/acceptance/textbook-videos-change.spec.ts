// Acceptance for #462: «Файлы» on a textbook's page adds videos to an existing
// set and takes them off, as it does tracks (#460). Taking one off closes it to
// the students and takes it off the lessons that have it; the answers a
// student gave under it stay, and the past lesson shows them on the student's
// card. A video in the plan of an upcoming lesson is refused, the lesson
// named (product owner, 2026-12-22).
//
// The lesson goes on now and is finished in the lesson mode, as in
// lesson-video-review.spec.ts. It is left finished among the day's lessons, so
// this file sits after the scenarios that look at them. The teacher starts
// signed in (sessions.setup.ts); her time zone and the student's are Moscow.
// The PDF, the video (a second of a moving square, recorded by the browser)
// and the tasks are synthetic, made here.
import { type APIRequestContext, type Browser, expect, type Locator, type Page, test as base } from "@playwright/test";
import { TEACHER_SESSION } from "./sessions";

// The student's browser and the assistant have no teacher session: contexts made here would otherwise inherit hers from test.use.
const NO_SESSION = { cookies: [], origins: [] };

const test = base.extend<{ assistant: APIRequestContext }>({
  assistant: async ({ playwright, baseURL }, use) => {
    const context = await playwright.request.newContext({ baseURL, storageState: NO_SESSION });
    await use(context);
    await context.dispose();
  },
});

test.use({ storageState: TEACHER_SESSION, permissions: ["clipboard-read", "clipboard-write"] });
// One token per teacher: creating one revokes the previous one.
test.describe.configure({ mode: "serial" });

const BOOK = "Demo Video Change Book";
const CLIP = "1-2-clip";
const HINT = "В Телемосте покажите окно «Экран для ученика» и включите звук";
const PRAISE = "Готово! Ответы отправлены, учитель посмотрит";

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

/** A second of a moving square, recorded by the browser as WebM. */
async function recordClip(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("2d")!;
    let frame = 0;
    const draw = () => {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, 64, 64);
      context.fillStyle = "#1565c0";
      context.fillRect(frame % 48, 16, 16, 16);
      frame += 2;
    };
    draw();
    const timer = setInterval(draw, 40);
    const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: "video/webm" });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    recorder.stop();
    await stopped;
    clearInterval(timer);
    const bytes = new Uint8Array(await new Blob(chunks, { type: "video/webm" }).arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  });
  return Buffer.from(base64, "base64");
}

function control(page: Page, name: string) {
  return page.getByRole("link", { name, exact: true }).or(page.getByRole("button", { name, exact: true }));
}

/** A moment's date in Moscow: «27 ноября». */
const dayMonth = (at: Date) => at.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" });

async function setTeacherTimeZone(page: Page, label: string) {
  await page.goto("/teacher/students");
  await control(page, "Настройки").click();
  await page.getByLabel("Часовой пояс").selectOption({ label });
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByText("Сохранено")).toBeVisible();
}

async function createToken(page: Page): Promise<string> {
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

const workbook = (page: string, exercise: string) => ({ book: "Workbook", unit: "1", page, exercise });
const lemon = {
  type: "single_choice",
  prompt: "Choose the colour of the lemon in the video.",
  options: ["yellow", "purple"],
  answer: 0,
  topic: "colours",
  skill: "listening",
  source: workbook("5", "1"),
};
const frog = {
  type: "gap",
  prompt: "Complete the sentence about the frog in the video.",
  text: "The frog ___ in the pond.",
  answers: [["swims"]],
  topic: "present simple",
  skill: "listening",
  source: workbook("5", "2"),
};

async function openUploadForm(page: Page) {
  await page.goto("/teacher/library");
  await control(page, "Учебники").click();
  await control(page, "Загрузить учебник").click();
}

/** Uploads a six-page book without videos; waits for the pages; returns the textbook's id. */
async function uploadBook(page: Page, title: string): Promise<string> {
  await openUploadForm(page);
  await page.getByLabel("Название").fill(title);
  await page.getByLabel("Уровень").selectOption("A2");
  await page.getByLabel("Student's Book (PDF)").setInputFiles({ name: "book.pdf", mimeType: "application/pdf", buffer: pdf(6) });
  await page.getByRole("button", { name: "Загрузить", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("region", { name: "Student's Book" }).getByText("Готов", { exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  return page.url().split("/").at(-1)!;
}

/** A student with the textbook chosen on the card and lesson 1.1 passed, so 1.2 comes next. Returns their card's address and their link. */
async function studentWithTextbook(page: Page, firstName: string, textbook: string): Promise<{ card: string; link: string }> {
  await page.goto("/teacher/students");
  await control(page, "Новый ученик").click();
  await page.getByLabel("Имя").fill(firstName);
  await page.getByLabel("Часовой пояс").selectOption({ label: "Москва" });
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { level: 1, name: firstName })).toBeVisible();
  const card = page.url();
  const block = page.getByRole("region", { name: "Учебник ученика" });
  await block.getByLabel("Учебник").selectOption({ label: textbook });
  await block.getByLabel("Пройденный урок").selectOption({ label: "Unit 1 · 1.1" });
  await block.getByRole("button", { name: "Сохранить учебник", exact: true }).click();
  await expect(block.getByText("Сохранено")).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await control(page, "Ссылка ученика").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/s#.+/);
  return { card, link: await page.evaluate(() => navigator.clipboard.readText()) };
}

/** «+ Урок» with the student at a moment, as Moscow's clock shows it. */
async function addLesson(page: Page, firstName: string, at: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  await page.goto("/teacher/schedule");
  await control(page, "+ Урок").click();
  await page.getByLabel("Ученик").selectOption({ label: firstName });
  await page.getByLabel("Дата").fill(`${part("year")}-${part("month")}-${part("day")}`);
  await page.getByLabel("Время", { exact: true }).fill(`${part("hour")}:${part("minute")}`);
  await page.getByRole("button", { name: "Сохранить урок", exact: true }).click();
  await expect(control(page, "+ Урок")).toBeVisible();
}

async function openPreparation(page: Page, firstName: string) {
  await page.goto("/teacher/prep");
  await page.getByRole("list", { name: "Предстоящие уроки" }).getByRole("listitem").filter({ hasText: firstName }).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/teacher\/prep\/[0-9a-f-]{36}$/);
}

/** Opens a link in a fresh browser without any session, as the student would, and waits for their page. */
async function openAsStudent(browser: Browser, link: string, firstName: string): Promise<Page> {
  const context = await browser.newContext({ storageState: NO_SESSION });
  const page = await context.newPage();
  await page.goto(link);
  await expect(page.getByText(firstName)).toBeVisible();
  await expect.poll(() => page.url()).not.toContain("#");
  return page;
}

const stages = (page: Page) => page.getByRole("list", { name: "План урока" }).getByRole("listitem");

/** One task under the video on the student's page, by its statement. */
function task(student: Page, prompt: string): Locator {
  return student.getByRole("region", { name: "Задания к видео" }).getByRole("listitem").filter({ hasText: prompt });
}

/** The set's videos in «Файлы». */
const videos = (page: Page) => page.getByRole("list", { name: "Видео" }).getByRole("listitem");

/** Adds the clip in «Файлы» of the set's page, open now; returns what the form said. */
async function addVideo(page: Page, name: string, video: Buffer): Promise<string> {
  const files = page.getByRole("region", { name: "Видео учебника" });
  await files.getByLabel("Файлы видео").setInputFiles({ name: `${name}.webm`, mimeType: "video/webm", buffer: video });
  await files.getByRole("button", { name: "Добавить видео", exact: true }).click();
  await expect(files.getByRole("status")).toContainText("Добавлено");
  return files.getByRole("status").innerText();
}

/** Presses «Убрать» at the video and agrees; returns what the confirmation said. */
async function takeOff(page: Page, name: string): Promise<string> {
  let message = "";
  page.once("dialog", (dialog) => {
    message = dialog.message();
    void dialog.accept();
  });
  await videos(page).filter({ hasText: name }).getByRole("button", { name: "Убрать", exact: true }).click();
  return message;
}

/** Adds the video to the plan open now, with both tasks of the bank, and saves it. */
async function planVideo(page: Page) {
  await page.getByLabel("Видео урока").selectOption({ label: CLIP });
  await control(page, "Добавить видео").click();
  const offered = stages(page).filter({ hasText: CLIP }).getByRole("list", { name: "Задания к видео" }).getByRole("listitem");
  await expect(offered).toHaveCount(2);
  for (const prompt of [lemon.prompt, frog.prompt]) await offered.filter({ hasText: prompt }).getByRole("checkbox", { name: "К видео" }).check();
  await savePlan(page);
}

async function savePlan(page: Page) {
  await control(page, "Сохранить план").click();
  await expect(page.getByText("План сохранён")).toBeVisible();
}

test("a video added to a set and marked on a lesson is watched and answered; taken off after the lesson, it is closed and the answers stay", async ({
  page,
  browser,
  assistant,
}) => {
  test.setTimeout(120_000);
  await setTeacherTimeZone(page, "Москва");
  const clip = await recordClip(page);
  const textbookId = await uploadBook(page, BOOK);
  const setPage = `/teacher/library/textbooks/${textbookId}`;

  // Added to the set, it plays there; the same name again adds nothing.
  expect(await addVideo(page, CLIP, clip)).toContain("Добавлено: 1");
  await expect(videos(page)).toHaveCount(1);
  await expect.poll(() => videos(page).first().locator("video").evaluate((element: HTMLVideoElement) => element.duration), { timeout: 10_000 }).toBeGreaterThan(0);
  expect(await addVideo(page, CLIP, clip)).toContain("Уже есть: 1");
  await expect(videos(page)).toHaveCount(1);

  // Marked on 1.2, whose bank has two tasks.
  const token = await createToken(page);
  const lesson = (name: string, from: number) => ({ title: name, pages: { students_book: { from, to: from + 1 } }, tracks: [], words: [] });
  const structure = { units: [{ title: "Unit 1", lessons: [lesson("1.1", 1), lesson("1.2", 3), lesson("1.3", 5)] }] };
  expect((await agentCall(assistant, token, "agent.saveTextbookStructure", { textbookId, structure })).status).toBe(200);
  await page.goto(setPage);
  const editor = page.getByRole("region", { name: "Структура" });
  await editor.getByRole("group", { name: "Юнит 1", exact: true }).getByRole("group", { name: "Урок 2", exact: true }).getByLabel("Видео").fill(CLIP);
  await editor.getByRole("button", { name: "Подтвердить", exact: true }).click();
  await expect(editor).toContainText("Подтверждена");
  const saved = await agentCall(assistant, token, "agent.textbookStructure", { textbookId }, true);
  const lessonId: string = saved.body.result.data.structure.units[0].lessons[1].id;
  expect((await agentCall(assistant, token, "agent.saveTextbookLessonTasks", { textbookId, lessonId, tasks: [lemon, frog], skipped: [] })).status).toBe(200);
  await page.reload();
  const bank = page.getByRole("region", { name: "Задания" }).getByRole("region", { name: "Урок 1.2", exact: true });
  await bank.getByRole("button", { name: "Подтвердить урок", exact: true }).click();
  await expect(bank.getByRole("list", { name: "Подтверждённые задания" }).getByRole("listitem")).toHaveCount(2);

  // The lesson going on now has it, opened to the student.
  const { card, link } = await studentWithTextbook(page, "Видео убрано", BOOK);
  await addLesson(page, "Видео убрано", new Date(Date.now() - 5 * 60_000));
  await openPreparation(page, "Видео убрано");
  await planVideo(page);
  await stages(page).filter({ hasText: CLIP }).getByRole("button", { name: "Открыть ученику", exact: true }).click();
  await expect(stages(page).filter({ hasText: CLIP })).toContainText("Открыто ученику");
  const preparation = page.url();

  // The student answers: right on the lemon, wrong on the frog.
  const student = await openAsStudent(browser, link, "Видео убрано");
  await student.getByRole("navigation", { name: "Разделы" }).getByRole("link", { name: /^Материалы урока/ }).click();
  await student.getByRole("region", { name: "Видео" }).getByRole("link", { name: CLIP }).click();
  await expect(student.getByRole("heading", { level: 1, name: CLIP })).toBeVisible();
  const watched = student.url();
  const file = new URL((await student.getByRole("main").locator("video").getAttribute("src"))!, watched).toString();
  expect((await student.request.get(file)).status()).toBe(200);
  await task(student, lemon.prompt).getByRole("button", { name: "yellow", exact: true }).click();
  await task(student, frog.prompt).getByRole("textbox").fill("jumps");
  await student.getByRole("region", { name: "Задания к видео" }).getByRole("button", { name: "Готово", exact: true }).click();
  await expect(student.getByRole("region", { name: "Задания к видео" })).toContainText(PRAISE);

  // While the lesson is still to finish, its plan holds the video.
  await page.goto(setPage);
  expect(await takeOff(page, CLIP)).toContain("из уроков: 1.2");
  const refused = page.getByRole("alert").filter({ hasText: "в плане урока" });
  await expect(refused).toContainText(`Видео убрано, ${dayMonth(new Date(Date.now() - 5 * 60_000))}`);
  await expect(videos(page)).toHaveCount(1);

  // The teacher finishes the lesson, then takes the video off.
  await page.goto(preparation);
  const opened = page.context().waitForEvent("page");
  await control(page, "Запустить урок").click();
  const stage = await opened;
  await expect(page.getByText(HINT)).toBeVisible();
  await control(page, "Завершить урок").click();
  await page.getByRole("dialog", { name: "Завершить урок" }).getByRole("button", { name: "Завершить урок", exact: true }).click();
  await expect(stage.getByText("Урок завершён")).toBeVisible();
  await stage.close();
  await page.goto(setPage);
  await takeOff(page, CLIP);
  await expect(videos(page)).toHaveCount(0);
  await page.getByRole("link", { name: "1.2", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "1.2" })).toBeVisible();
  await expect(page.getByText(CLIP)).toHaveCount(0);

  // The student no longer opens it.
  expect((await student.goto(watched))!.status()).toBe(404);
  expect((await student.request.get(file)).status()).toBe(404);
  await student.context().close();

  // The past lesson shows the tasks with the answers.
  await page.goto(card);
  const past = page.getByRole("region", { name: "История уроков" }).getByRole("listitem").filter({ hasText: "проведён" });
  await past.getByText(`Ответы к видео «${CLIP}»`).click();
  const answers = past.getByRole("list", { name: `Ответы к видео «${CLIP}»` }).getByRole("listitem");
  await expect(answers).toHaveCount(2);
  await expect(answers.filter({ hasText: lemon.prompt })).toContainText("yellow");
  await expect(answers.filter({ hasText: lemon.prompt })).toContainText("верно");
  await expect(answers.filter({ hasText: frog.prompt })).toContainText("jumps");
  await expect(answers.filter({ hasText: frog.prompt })).toContainText("неверно");
});
