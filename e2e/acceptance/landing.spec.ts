// Acceptance for #435: the landing's frame. The teacher the deployment names
// (teacher-a on the local stand and in these scenarios) writes her landing in
// «Лендинг»: the header, the first screen, «Как я работаю», «Обо мне», «Как
// начать», «Цена», the final call, the footer and the personal data policy.
// She saves a draft, looks at «Предпросмотр» and presses «Опубликовать»;
// then `/` shows the landing to anyone, without signing in. Without a
// published landing `/` leads to the workspace as before. Without the
// policy's text «Опубликовать» is refused. An edit after publishing reaches
// `/` only with the next «Опубликовать»; «Снять с публикации» brings the
// workspace back. An empty block is not shown. The page adapts from a 360 px
// phone to a desktop: no sideways scrolling, and the header's «Пробный урок»
// stays on a phone while its menu hides (product owner, 2026-11-29). Another
// teacher has no «Лендинг»; that nobody but the owner gets the draft is
// pinned by an integration test.
//
// The teacher starts signed in (sessions.setup.ts). Every text is synthetic.
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { SECOND_TEACHER_SESSION, TEACHER_SESSION } from "./sessions";

test.use({ storageState: TEACHER_SESSION });
// The landing written by one scenario is used by the next ones.
test.describe.configure({ mode: "serial" });

// A parent's browser has no teacher session: contexts made here would otherwise inherit hers from test.use.
const NO_SESSION = { cookies: [], origins: [] };
const SIGN_IN_URL = /\/sign-in(\?.*)?$/;
const SIGN_UP = "Записаться на бесплатный пробный урок";
const TITLE = "Английский без страха для синтетических школьников";
const NEW_TITLE = "Английский смелыми шагами для синтетических школьников";
const POLICY = "Синтетическая политика: данные заявки хранятся у учителя и удаляются по просьбе родителя.";

// A 1×1 PNG, written for this test.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

function control(page: Page, name: string) {
  return page.getByRole("link", { name, exact: true }).or(page.getByRole("button", { name, exact: true }));
}

function block(page: Page, name: string): Locator {
  return page.getByRole("region", { name, exact: true });
}

async function openEditor(page: Page) {
  await page.goto("/teacher/students");
  await control(page, "Лендинг").click();
  await expect(page.getByRole("heading", { level: 1, name: "Лендинг" })).toBeVisible();
}

async function saveDraft(page: Page) {
  await control(page, "Сохранить черновик").click();
  await expect(page.getByRole("status").filter({ hasText: "Сохранено" })).toBeVisible();
}

async function publish(page: Page) {
  await control(page, "Опубликовать").click();
  await expect(page.getByRole("status").filter({ hasText: "Опубликовано" })).toBeVisible();
}

async function openAsParent(browser: Browser, width = 1280): Promise<Page> {
  const context = await browser.newContext({ storageState: NO_SESSION, viewport: { width, height: 900 } });
  const page = await context.newPage();
  await page.goto("/");
  return page;
}

/** Fills every block but «Как начать» and the policy. */
async function fillLanding(page: Page) {
  const header = block(page, "Шапка");
  await header.getByLabel("Имя").fill("Синтия Тестова");
  await header.getByLabel("Подпись").fill("педагог английского");

  const first = block(page, "Первый экран");
  await first.getByLabel("Заголовок", { exact: true }).fill(TITLE);
  await first.getByLabel("Подзаголовок").fill("Индивидуальные онлайн-занятия для синтетических школьников.");
  await first.getByLabel("Слоган").fill("Сначала смелость, потом оценки.");
  await first.getByLabel("Полоса доверия").fill("Педагогическое образование\nПробный урок бесплатно");
  await first.getByLabel("Фото").setInputFiles({ name: "hero.png", mimeType: "image/png", buffer: PNG });
  await expect(first.getByRole("img", { name: "Фото первого экрана" })).toBeVisible();

  const method = block(page, "Как я работаю");
  for (const [n, [title, text]] of [
    ["Без давления", "Ошибка — материал для работы."],
    ["Пробел за пробелом", "Закрываем пробелы по одному."],
  ].entries()) {
    await control(page, "Добавить карточку").click();
    const card = method.getByRole("group", { name: `Карточка ${n + 1}`, exact: true });
    await card.getByLabel("Название").fill(title);
    await card.getByLabel("Текст").fill(text);
  }

  const about = block(page, "Обо мне");
  await about.getByLabel("Заголовок", { exact: true }).fill("Привет, я Синтия");
  await about.getByLabel("Текст").fill("Первый синтетический абзац.\n\nВторой синтетический абзац.");
  await about.getByLabel("Факты").fill("Красный диплом\nЗанимаюсь онлайн");
  await about.getByLabel("Фото").setInputFiles({ name: "about.png", mimeType: "image/png", buffer: PNG });

  const price = block(page, "Цена");
  await price.getByLabel("Цена").fill("1000 ₽");
  await price.getByLabel("За что").fill("за занятие 60 минут");
  await price.getByLabel("Рекомендация").fill("Рекомендую 2 занятия в неделю.");
  await price.getByLabel("С чем обычно приходят").fill("Закрыть пробелы — к концу четверти\nЗаговорить без страха — для тех, кто молчит");
  await price.getByLabel("Что входит").fill("Индивидуальное занятие онлайн\nОтчёты для родителя");
  await price.getByLabel("Про фиксацию цены").fill("Цена закрепляется на полгода.");
  await price.getByLabel("Удобное время").fill("После школы по Москве и Новосибирску.");

  const final = block(page, "Финальный призыв");
  await final.getByLabel("Заголовок", { exact: true }).fill("Первый шаг — просто знакомство");
  await final.getByLabel("Текст").fill("Бесплатно, 45 минут, без обязательств.");

  const footer = block(page, "Подвал");
  await footer.getByLabel("Telegram").fill("https://t.me/demo_teacher");
  await footer.getByLabel("Почта").fill("teacher-a@example.test");
}

test("without a published landing, `/` leads to the workspace", async ({ browser }) => {
  const parent = await openAsParent(browser);
  await expect(parent).toHaveURL(SIGN_IN_URL);
  await parent.context().close();
});

test("another teacher has no «Лендинг»", async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: SECOND_TEACHER_SESSION })).newPage();
  await page.goto("/teacher/students");
  await expect(page.getByRole("heading", { level: 1, name: "Ученики" })).toBeVisible();
  await expect(control(page, "Лендинг")).toHaveCount(0);
  await page.goto("/teacher/landing");
  await expect(page.getByRole("heading", { level: 1, name: "Лендинг" })).toHaveCount(0);
  await page.context().close();
});

test("«Опубликовать» without the policy's text is refused and says why", async ({ page, browser }) => {
  await openEditor(page);
  await fillLanding(page);
  await saveDraft(page);
  await control(page, "Опубликовать").click();
  await expect(page.getByRole("alert")).toContainText("политик");

  const parent = await openAsParent(browser);
  await expect(parent).toHaveURL(SIGN_IN_URL);
  await parent.context().close();
});

test("the teacher sees the preview, publishes, and `/` shows the landing and its policy without signing in", async ({
  page,
  browser,
}) => {
  await openEditor(page);
  await expect(block(page, "Первый экран").getByLabel("Заголовок", { exact: true })).toHaveValue(TITLE);
  await block(page, "Политика обработки данных").getByLabel("Текст политики").fill(POLICY);
  await saveDraft(page);

  await control(page, "Предпросмотр").click();
  await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  await page.goBack();
  await publish(page);

  const parent = await openAsParent(browser);
  await expect(parent).not.toHaveURL(SIGN_IN_URL);
  await expect(parent.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  const main = parent.getByRole("main");
  for (const text of [
    "Сначала смелость, потом оценки.",
    "Педагогическое образование",
    "Без давления",
    "Закрываем пробелы по одному.",
    "Привет, я Синтия",
    "Второй синтетический абзац.",
    "1000 ₽",
    "Цена закрепляется на полгода.",
    "Заговорить без страха",
    "Первый шаг — просто знакомство",
  ]) {
    await expect(main).toContainText(text);
  }
  // The photos load from the platform.
  const hero = parent.getByRole("img", { name: "Фото первого экрана" });
  await expect(hero).toBeVisible();
  await expect.poll(() => hero.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  // One action, always with the same words: on the first screen, after «Как я работаю», in «Цена» and in the final call.
  await expect(parent.getByRole("link", { name: SIGN_UP, exact: true })).toHaveCount(4);
  // The empty «Как начать» is not shown.
  await expect(parent.getByRole("heading", { name: "Как начать" })).toHaveCount(0);
  // The header's menu leads to the blocks on the page.
  await expect(parent.getByRole("navigation").getByRole("link", { name: "Цена", exact: true })).toHaveAttribute("href", /#/);

  await parent.getByRole("link", { name: "Политика обработки персональных данных" }).click();
  await expect(parent.getByRole("main")).toContainText(POLICY);
  await parent.context().close();
});

for (const width of [360, 768, 1280]) {
  test(`at ${width} px the landing fits the screen, with «Пробный урок» in the header`, async ({ browser }) => {
    const parent = await openAsParent(browser, width);
    await expect(parent.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
    const sideways = await parent.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
    await expect(parent.getByRole("banner").getByRole("link", { name: "Пробный урок", exact: true })).toBeInViewport();
    const menu = parent.getByRole("navigation").getByRole("link", { name: "Цена", exact: true });
    if (width < 768) await expect(menu).toBeHidden();
    else await expect(menu).toBeVisible();
    await parent.context().close();
  });
}

test("an edit after publishing reaches `/` only with the next «Опубликовать»", async ({ page, browser }) => {
  await openEditor(page);
  await block(page, "Первый экран").getByLabel("Заголовок", { exact: true }).fill(NEW_TITLE);
  await saveDraft(page);

  const before = await openAsParent(browser);
  await expect(before.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  await before.context().close();

  await publish(page);
  const after = await openAsParent(browser);
  await expect(after.getByRole("heading", { level: 1, name: NEW_TITLE })).toBeVisible();
  await after.context().close();
});

test("«Снять с публикации» brings `/` back to the workspace", async ({ page, browser }) => {
  await openEditor(page);
  await control(page, "Снять с публикации").click();
  await expect(page.getByRole("status").filter({ hasText: "Снято с публикации" })).toBeVisible();

  const parent = await openAsParent(browser);
  await expect(parent).toHaveURL(SIGN_IN_URL);
  await parent.context().close();
});
