// Acceptance for #480: the last book the student sees — the student's book or
// the workbook — cannot be taken off a set, even while the teacher's book
// stays: the lesson would have nothing to show (product owner, 2026-12-22).
// It can still be replaced.
//
// The teacher starts signed in (sessions.setup.ts). The books are synthetic,
// made here: pages that say their number.
import { expect, type Page, test } from "@playwright/test";
import { TEACHER_SESSION } from "./sessions";

test.use({ storageState: TEACHER_SESSION });

const BOOK = "Demo Last Student Book";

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

const book = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const file = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });
const button = (page: Page, name: string, action: string) => book(page, name).getByRole("button", { name: action, exact: true });

test("the last book the student sees has no «Убрать» beside a teacher's book; with another added, either can go, not both", async ({ page }) => {
  await page.goto("/teacher/library/textbooks/new");
  await page.getByLabel("Название").fill(BOOK);
  await page.getByLabel("Уровень").selectOption("A2");
  await page.getByLabel("Student's Book (PDF)").setInputFiles(file("students-book.pdf", pdf(2)));
  await page.getByLabel("Teacher's Book (PDF)").setInputFiles(file("teachers-book.pdf", pdf(2)));
  await page.getByRole("button", { name: "Загрузить", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: BOOK })).toBeVisible();

  await expect(button(page, "Student's Book", "Заменить")).toBeVisible();
  await expect(button(page, "Student's Book", "Убрать")).toHaveCount(0);
  await expect(button(page, "Teacher's Book", "Убрать")).toBeVisible();

  // The page shows the workbook by itself once it is saved.
  await page.getByLabel("Workbook (PDF)").setInputFiles(file("workbook.pdf", pdf(2)));
  await control(page, "Добавить Workbook").click();
  await expect(button(page, "Workbook", "Убрать")).toBeVisible({ timeout: 30_000 });
  await expect(button(page, "Student's Book", "Убрать")).toBeVisible();

  page.once("dialog", (dialog) => void dialog.accept());
  await button(page, "Student's Book", "Убрать").click();
  await expect(book(page, "Student's Book")).toHaveCount(0);
  await expect(button(page, "Workbook", "Заменить")).toBeVisible();
  await expect(button(page, "Workbook", "Убрать")).toHaveCount(0);
  await expect(button(page, "Teacher's Book", "Убрать")).toBeVisible();
});
