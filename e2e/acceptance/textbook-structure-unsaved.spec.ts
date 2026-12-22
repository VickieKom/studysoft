// Acceptance for #468: edits of a textbook's units and lessons not saved yet
// are not lost without a word when a file is taken off in «Файлы» on the same
// page. Taking off a file the saved lessons use would drop them: the question
// says so, and declined, everything stays. A file no saved lesson uses leaves
// the edits as they are, and they can be saved after it.
//
// The teacher starts signed in (sessions.setup.ts). The files are synthetic,
// made here: pages that say their number, tracks of silence.
import { expect, type Page, test } from "@playwright/test";
import { TEACHER_SESSION } from "./sessions";

test.use({ storageState: TEACHER_SESSION });

const BOOK = "Demo Unsaved Structure";
const WARNING = "Несохранённые изменения";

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

const file = (name: string, pages: number) => ({ name, mimeType: "application/pdf", buffer: pdf(pages) });
const track = (name: string) => ({ name: `${name}.mp3`, mimeType: "audio/mpeg", buffer: mp3() });

const files = (page: Page) => page.getByRole("region", { name: "Файлы", exact: true });
const outline = (page: Page) => page.getByRole("region", { name: "Структура" });
const book = (page: Page, name: string) => files(page).getByRole("region", { name, exact: true });
const trackItem = (page: Page, name: string) =>
  files(page).getByRole("list", { name: "Треки", exact: true }).getByRole("listitem").filter({ hasText: name });

/** Presses «Убрать» of a file, answers the question, and gives what it said. */
async function takeOff(page: Page, of: ReturnType<typeof book>, accept: boolean): Promise<string> {
  let said = "";
  page.once("dialog", (dialog) => {
    said = dialog.message();
    void (accept ? dialog.accept() : dialog.dismiss());
  });
  await of.getByRole("button", { name: "Убрать", exact: true }).click();
  return said;
}

test("unsaved edits of the lessons are kept, or the teacher is asked first, when a track or a book is taken off", async ({ page }) => {
  await page.goto("/teacher/library/textbooks/new");
  await page.getByLabel("Название").fill(BOOK);
  await page.getByLabel("Уровень").selectOption("A2");
  await page.getByLabel("Student's Book (PDF)").setInputFiles(file("students-book.pdf", 2));
  await page.getByLabel("Workbook (PDF)").setInputFiles(file("workbook.pdf", 2));
  await page.getByLabel("Треки").setInputFiles([track("1-01"), track("1-02")]);
  await page.getByRole("button", { name: "Загрузить", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: BOOK })).toBeVisible();
  await expect(async () => {
    await page.reload();
    for (const name of ["Student's Book", "Workbook"]) await expect(book(page, name).getByText("Готов", { exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 60_000 });

  await control(page, "Разметить вручную").click();
  const title = outline(page).getByLabel("Название урока");
  const tracks = outline(page).getByLabel("Треки");
  await outline(page).getByLabel("Название юнита").fill("Unit 1");
  await title.fill("1.1");
  await tracks.fill("1-01");
  for (const field of ["Student's Book с", "Workbook с"]) await outline(page).getByLabel(field).fill("1");
  await control(page, "Подтвердить").click();
  await expect(outline(page)).toContainText("Подтверждена");

  // Nothing unsaved: the question says nothing of it.
  await control(page, "Изменить").click();
  await files(page).getByText("Показать треки").click();
  expect(await takeOff(page, trackItem(page, "1-01"), false)).not.toContain(WARNING);

  // A track only the unsaved edits name goes, and they stay without it.
  await title.fill("1.1 edited");
  await tracks.fill("1-01, 1-02");
  expect(await takeOff(page, trackItem(page, "1-02"), true)).not.toContain(WARNING);
  await expect(trackItem(page, "1-02")).toHaveCount(0);
  await expect(title).toHaveValue("1.1 edited");
  await expect(tracks).toHaveValue("1-01");

  // What a saved lesson uses: the teacher is asked first, and declines.
  for (const of of [trackItem(page, "1-01"), book(page, "Workbook")]) {
    expect(await takeOff(page, of, false)).toContain(WARNING);
    await expect(title).toHaveValue("1.1 edited");
  }

  // Saved as a draft, they stay when the track goes.
  await control(page, "Сохранить черновик").click();
  await expect(outline(page)).toContainText("Черновик, не подтверждён");
  expect(await takeOff(page, trackItem(page, "1-01"), true)).not.toContain(WARNING);
  await expect(trackItem(page, "1-01")).toHaveCount(0);
  await expect(tracks).toHaveValue("");
  await expect(title).toHaveValue("1.1 edited");

  // Accepted, the unsaved edits go with the book.
  await title.fill("1.1 edited again");
  expect(await takeOff(page, book(page, "Workbook"), true)).toContain(WARNING);
  await expect(book(page, "Workbook")).toHaveCount(0);
  await expect(title).toHaveValue("1.1 edited");
});
