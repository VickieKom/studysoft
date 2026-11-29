import Link from "next/link";
import { notFound } from "next/navigation";
import { LandingPage } from "@/components/landing-page";
import { isNotFound } from "@/server/router";
import { teacherCaller } from "../../caller";

export const metadata = { title: "Предпросмотр лендинга — StudySoft" };

// «Предпросмотр» (#435): the saved draft as `/` will show it once published.
export default async function LandingPreviewPage() {
  const { caller } = await teacherCaller();
  let draft;
  try {
    draft = await caller.teacher.landing.draft();
  } catch (error) {
    if (isNotFound(error)) notFound();
    throw error;
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="flex flex-wrap items-center gap-3 rounded-control bg-warning-bg px-3 py-2 text-small text-warning">
        Предпросмотр сохранённого черновика — так страница будет выглядеть после публикации.
        <Link href="/teacher/landing" className="font-semibold underline">
          ← К редактору
        </Link>
      </p>
      <div className="overflow-hidden rounded-card border border-border">
        <LandingPage content={draft.content} />
      </div>
    </div>
  );
}
