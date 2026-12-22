"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "./button";
import { routerClient } from "./router-client";
import { refusal } from "./textbook-upload-form";

/** «Удалить учебник» (#463): the whole set, once the teacher confirms; refused, with who uses it named, while it is in use. */
export function TextbookDelete({ textbookId, title }: { textbookId: string; title: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!window.confirm(`Удалить учебник «${title}»? Удалятся его файлы, разметка и банк заданий. Вернуть их нельзя`)) return;
    setError(null);
    setPending(true);
    try {
      await routerClient.teacher.textbooks.delete.mutate({ id: textbookId });
      router.push("/teacher/library/textbooks");
      router.refresh();
    } catch (caught) {
      setError(refusal(caught) ?? "Не получилось удалить. Попробуйте ещё раз");
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="secondary" disabled={pending} onClick={() => void remove()}>
        Удалить учебник
      </Button>
      {error && (
        <p role="alert" className="rounded-control bg-danger-bg px-3 py-2 text-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
