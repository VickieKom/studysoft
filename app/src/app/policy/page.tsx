import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { paragraphs } from "@/domain/landing";
import { createServerCaller } from "@/server/router";

export const dynamic = "force-dynamic";

// The personal data policy of the published landing (#435), opened from its footer and its form.
export default async function Policy() {
  const landing = await createServerCaller(await headers()).landing.published();
  if (!landing) notFound();
  return (
    <div className="landing min-h-screen">
      <main className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-12">
        <p>
          <Link href="/" className="landing-link font-bold">
            ← На главную
          </Link>
        </p>
        <h1 className="text-[28px] font-extrabold leading-tight">Политика обработки персональных данных</h1>
        {paragraphs(landing.policy).map((part, i) => (
          <p key={i} className="whitespace-pre-line">
            {part}
          </p>
        ))}
      </main>
    </div>
  );
}
