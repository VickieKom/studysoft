// Acceptance for #341: «Метрики» in «Привлечение клиентов», for a period, this
// month by default. The requests of the period — by their date — and how far
// each went: the furthest stage it reached counts, so a request declined
// after its offer still counts at the intro and the offer (product owner,
// 2026-11-29). «Воронка» shows, for each step from «Заявки» to «Стал
// учеником», the requests that reached it and the conversion from the step
// before; «По источникам» the same for each source; «Отказы» the reasons with
// their counts; «Деньги по источникам» the payments made in the period by the
// students from requests, by source, and of the other students as «Без
// источника». That deleted requests count anonymously, that another teacher's
// never count and the calculation itself are pinned by integration and unit
// tests.
//
// The teacher starts signed in (sessions.setup.ts); her time zone is set to
// Moscow. The scenario's requests and payments are in March 2025, a month no
// other scenario uses, so its counts are exact. Names and amounts are synthetic.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { TEACHER_SESSION } from "./sessions";

test.use({ storageState: TEACHER_SESSION });
// The requests of the first scenario are counted by the next ones.
test.describe.configure({ mode: "serial" });

const FROM = "2025-03-01";
const TO = "2025-03-31";

function control(page: Page, name: string) {
  return page.getByRole("link", { name, exact: true }).or(page.getByRole("button", { name, exact: true }));
}

/** «4 000 ₽», whatever the kind of space. */
const money = (value: string) => new RegExp(value.replace(/ /g, "\\s"));

async function setTeacherTimeZone(page: Page, label: string) {
  await page.goto("/teacher/students");
  await control(page, "Настройки").click();
  await page.getByLabel("Часовой пояс").selectOption({ label });
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByText("Сохранено")).toBeVisible();
}

async function openSection(page: Page) {
  await page.goto("/teacher/students");
  await control(page, "Привлечение клиентов").click();
  await expect(page.getByRole("heading", { level: 1, name: "Привлечение клиентов" })).toBeVisible();
}

function request(page: Page, firstName: string): Locator {
  return page.getByRole("listitem").filter({ hasText: firstName });
}

/** «Новая заявка» from a source, dated in the scenario's month. */
async function newRequest(page: Page, firstName: string, source: string, date: string) {
  await openSection(page);
  await control(page, "Новая заявка").click();
  await page.getByLabel("Имя ребёнка").fill(firstName);
  await page.getByLabel("Источник").selectOption({ label: source });
  await page.getByLabel("Дата").fill(date);
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByRole("region", { name: "Заявка", exact: true }).getByRole("listitem").filter({ hasText: firstName })).toHaveCount(1);
}

async function moveTo(page: Page, firstName: string, stage: string) {
  await openSection(page);
  await request(page, firstName).getByLabel("Этап").selectOption({ label: stage });
  await expect(page.getByRole("region", { name: stage, exact: true }).getByRole("listitem").filter({ hasText: firstName })).toHaveCount(1);
}

async function decline(page: Page, firstName: string, reason: string) {
  await openSection(page);
  await request(page, firstName).getByLabel("Этап").selectOption({ label: "Отказ" });
  const dialog = page.getByRole("dialog", { name: "Отказ" });
  await dialog.getByLabel("Причина").selectOption({ label: reason });
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByRole("region", { name: "Отказ", exact: true }).getByRole("listitem").filter({ hasText: firstName })).toHaveCount(1);
}

/** On the open card: prepaid in roubles, and one payment on a date. */
async function pay(page: Page, amount: string, date: string) {
  const block = page.getByRole("region", { name: "Оплаты" });
  await block.getByLabel("Формат оплаты").selectOption({ label: "Предоплата" });
  await block.getByLabel("Цена урока").fill("1000");
  await block.getByLabel("Валюта").selectOption({ label: "₽" });
  await block.getByRole("button", { name: "Сохранить условия", exact: true }).click();
  await expect(block.getByText("Условия сохранены")).toBeVisible();
  await control(page, "Добавить оплату").click();
  await block.getByLabel("Дата").fill(date);
  await block.getByLabel("Сумма").fill(amount);
  await block.getByRole("button", { name: "Сохранить оплату", exact: true }).click();
  await expect(control(page, "Добавить оплату")).toBeVisible();
}

/** «Метрики» for the scenario's month. */
async function openMetrics(page: Page) {
  await openSection(page);
  await control(page, "Метрики").click();
  await expect(page.getByRole("heading", { level: 1, name: "Метрики" })).toBeVisible();
  await page.getByLabel("С", { exact: true }).fill(FROM);
  await page.getByLabel("По", { exact: true }).fill(TO);
  await control(page, "Показать").click();
  await expect(page.getByLabel("С", { exact: true })).toHaveValue(FROM);
}

/** A step's row of a table: its count and its conversion. */
function step(table: Locator, name: string): Locator {
  return table.getByRole("row").filter({ has: table.page().getByRole("rowheader", { name, exact: true }) });
}

test.beforeAll(async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: TEACHER_SESSION })).newPage();
  await setTeacherTimeZone(page, "Москва");
  await page.context().close();
});

test("requests of March from Avito and Profi.ru at different stages, a student from one, and payments", async ({ page }) => {
  // Avito: one becomes a student and pays 4 000 ₽; one is declined after its offer; one stays a request.
  await newRequest(page, "Метрика Ава", "Авито", "2025-03-03");
  await openSection(page);
  await request(page, "Метрика Ава").getByRole("link", { name: "Открыть" }).click();
  await control(page, "Стал учеником").click();
  await expect(page.getByRole("heading", { level: 1, name: "Метрика Ава" })).toBeVisible();
  await pay(page, "4000", "2025-03-15");

  await newRequest(page, "Метрика Аваоффер", "Авито", "2025-03-05");
  await moveTo(page, "Метрика Аваоффер", "Оффер отправлен");
  await decline(page, "Метрика Аваоффер", "Дорого");

  await newRequest(page, "Метрика Аважду", "Авито", "2025-03-10");

  // Profi.ru: one is declined after its intro was booked; one stays a request.
  await newRequest(page, "Метрика Профи", "Профи.ру", "2025-03-12");
  await moveTo(page, "Метрика Профи", "Вводный записан");
  await decline(page, "Метрика Профи", "Не подошло время");

  await newRequest(page, "Метрика Профижду", "Профи.ру", "2025-03-20");

  // A request of another month is not counted.
  await newRequest(page, "Метрика Апрель", "Авито", "2025-04-02");

  // A student added without a request pays 1 500 ₽ in March.
  await page.goto("/teacher/students");
  await control(page, "Новый ученик").click();
  await page.getByLabel("Имя").fill("Метрика Беззаявки");
  await page.getByLabel("Часовой пояс").selectOption({ label: "Москва" });
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Метрика Беззаявки" })).toBeVisible();
  await pay(page, "1500", "2025-03-20");
});

test("«Воронка» shows the requests that reached each step and the conversion from the step before", async ({ page }) => {
  await openMetrics(page);
  const funnel = page.getByRole("region", { name: "Воронка" });
  const expected: [string, string, string | null][] = [
    ["Заявки", "5", null],
    ["Вводный записан", "3", "60%"],
    ["Вводный проведён", "2", "67%"],
    ["Оффер отправлен", "2", "100%"],
    ["Стал учеником", "1", "50%"],
  ];
  for (const [name, count, conversion] of expected) {
    const row = step(funnel, name);
    await expect(row.getByRole("cell").first()).toHaveText(count);
    if (conversion) await expect(row).toContainText(conversion);
  }
});

test("«По источникам» shows the same for Avito and for Profi.ru", async ({ page }) => {
  await openMetrics(page);
  const bySource = page.getByRole("region", { name: "По источникам" });
  const avito = bySource.getByRole("table", { name: "Авито" });
  for (const [name, count] of [
    ["Заявки", "3"],
    ["Вводный записан", "2"],
    ["Вводный проведён", "2"],
    ["Оффер отправлен", "2"],
    ["Стал учеником", "1"],
  ]) {
    await expect(step(avito, name!).getByRole("cell").first()).toHaveText(count!);
  }
  const profi = bySource.getByRole("table", { name: "Профи.ру" });
  for (const [name, count] of [
    ["Заявки", "2"],
    ["Вводный записан", "1"],
    ["Вводный проведён", "0"],
    ["Оффер отправлен", "0"],
    ["Стал учеником", "0"],
  ]) {
    await expect(step(profi, name!).getByRole("cell").first()).toHaveText(count!);
  }
  // A source without requests in the period has no table.
  await expect(bySource.getByRole("table", { name: "Соцсеть" })).toHaveCount(0);
});

test("«Отказы» shows the reasons with their counts, and «Деньги по источникам» the payments of the period", async ({ page }) => {
  await openMetrics(page);
  const declines = page.getByRole("region", { name: "Отказы" });
  await expect(declines.getByRole("listitem").filter({ hasText: "Дорого" })).toContainText("1");
  await expect(declines.getByRole("listitem").filter({ hasText: "Не подошло время" })).toContainText("1");
  await expect(declines.getByRole("listitem")).toHaveCount(2);

  const paid = page.getByRole("region", { name: "Деньги по источникам" });
  await expect(paid.getByRole("listitem").filter({ hasText: "Авито" })).toContainText(money("4 000 ₽"));
  await expect(paid.getByRole("listitem").filter({ hasText: "Без источника" })).toContainText(money("1 500 ₽"));
  await expect(paid.getByRole("listitem").filter({ hasText: "Профи.ру" })).toHaveCount(0);
});

test("«Метрики» opens on this month", async ({ page }) => {
  await openSection(page);
  await control(page, "Метрики").click();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  await expect(page.getByLabel("С", { exact: true })).toHaveValue(`${today.slice(0, 8)}01`);
  await expect(page.getByLabel("По", { exact: true })).toHaveValue(today);
});
