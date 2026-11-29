import { notFound } from "next/navigation";
import { LandingEditor } from "@/components/landing-editor";
import { isNotFound } from "@/server/router";
import { teacherCaller } from "../caller";

export const metadata = { title: "Лендинг — StudySoft" };

// «Лендинг» (#435): only the teacher the deployment names has it; for anyone else it is the same 404.
export default async function LandingEditorPage() {
  const { caller } = await teacherCaller();
  let draft;
  try {
    draft = await caller.teacher.landing.draft();
  } catch (error) {
    if (isNotFound(error)) notFound();
    throw error;
  }
  return (
    <main className="flex flex-col gap-4">
      <h1 className="text-h1 font-bold">Лендинг</h1>
      <p className="text-text-secondary">Страница по адресу сайта для родителей. Заполните блоки, сохраните черновик, посмотрите предпросмотр и опубликуйте.</p>
      <LandingEditor initial={draft.content} published={draft.published} unpublishedChanges={draft.unpublishedChanges} />
    </main>
  );
}
