// Acceptance for #472: adding files to a textbook set stops at the set's
// limit. The file the limit refuses is the last one uploaded; the message names
// the limit and every file not added. A file refused for itself, here not a
// video inside, does not stop the ones after it.
//
// The teacher starts signed in (sessions.setup.ts). The files are synthetic,
// made here: a page that says its number, a video's first bytes.
import { expect, test } from "@playwright/test";
import { TEACHER_SESSION } from "./sessions";

test.use({ storageState: TEACHER_SESSION });

const BOOK = "Demo Full Set";
/** The most videos in one set. */
const MOST = 100;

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

const MP4 = Buffer.concat([Buffer.from("\0\0\0\x18ftypisom\0\0\0\0isommp41", "latin1"), Buffer.alloc(200)]);
const video = (name: string, buffer = MP4) => ({ name: `${name}.mp4`, mimeType: "video/mp4", buffer });

test("a set one video short of the limit takes one more; the rest are named, and none is uploaded after the refused one", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/teacher/library/textbooks/new");
  await page.getByLabel("Название").fill(BOOK);
  await page.getByLabel("Уровень").selectOption("A2");
  await page.getByLabel("Student's Book (PDF)").setInputFiles({ name: "students-book.pdf", mimeType: "application/pdf", buffer: pdf(1) });
  await page.getByLabel("Видео", { exact: true }).setInputFiles(Array.from({ length: MOST - 1 }, (_, i) => video(`clip-${i + 1}`)));
  await page.getByRole("button", { name: "Загрузить", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: BOOK })).toBeVisible({ timeout: 60_000 });

  let uploads = 0;
  page.on("request", (request) => {
    if (request.method() === "PUT") uploads++;
  });
  const files = page.getByRole("region", { name: "Файлы", exact: true });
  await files.getByLabel("Файлы видео").setInputFiles([video("new-1", Buffer.from("not a video")), video("new-2"), video("new-3"), video("new-4"), video("new-5")]);
  await files.getByRole("button", { name: "Добавить видео", exact: true }).click();

  await expect(files.getByRole("status")).toContainText("Добавлено: 1");
  const alert = files.getByRole("alert");
  await expect(alert).toContainText(`Не больше ${MOST} видео`);
  for (const name of ["new-1", "new-3", "new-4", "new-5"]) await expect(alert).toContainText(name);
  await expect(alert).not.toContainText("new-2");
  // new-1 is refused for itself, new-2 fits, new-3 meets the limit.
  expect(uploads).toBe(3);
  await expect(files.getByRole("list", { name: "Видео", exact: true }).getByRole("listitem")).toHaveCount(MOST);
});
