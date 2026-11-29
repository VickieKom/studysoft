"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { LANDING_LIMITS, type LandingContent, type LandingItem, type LandingPhoto, MAX_LANDING_PHOTO_BYTES } from "@/domain/landing";
import { Button } from "./button";
import { routerClient } from "./router-client";

const field = "h-10 rounded-control border border-border bg-bg px-3";
const area = "rounded-control border border-border bg-bg px-3 py-2";
const label = "flex flex-col gap-1 text-small";

const message = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : "Не получилось. Попробуйте ещё раз");

function Block({ name, hint, children }: { name: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={name} className="flex flex-col gap-3 rounded-card border border-border p-4">
      <h2 className="text-h3 font-semibold">{name}</h2>
      {hint && <p className="text-small text-text-secondary">{hint}</p>}
      {children}
    </section>
  );
}

function Line({ name, value, onChange }: { name: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className={label}>
      {name}
      <input value={value} maxLength={LANDING_LIMITS.line} onChange={(event) => onChange(event.target.value)} className={field} />
    </label>
  );
}

function Text({ name, value, onChange, hint, rows = 3, max = LANDING_LIMITS.text }: { name: string; value: string; onChange: (value: string) => void; hint?: string; rows?: number; max?: number }) {
  return (
    <label className={label}>
      {name}
      {hint && <span className="text-caption text-text-secondary">{hint}</span>}
      <textarea value={value} maxLength={max} rows={rows} onChange={(event) => onChange(event.target.value)} className={area} />
    </label>
  );
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Не получилось прочитать файл"));
    reader.readAsDataURL(file);
  });
}

function Photo({ alt, value, onChange, onError }: { alt: string; value: string | null; onChange: (value: string | null) => void; onError: (error: string) => void }) {
  return (
    <div className="flex flex-col gap-2 text-small">
      <label className={label}>
        Фото
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (file.size > MAX_LANDING_PHOTO_BYTES) return onError("Фото больше 5 МБ");
            onChange(await readAsDataUrl(file));
          }}
        />
      </label>
      {value && (
        <div className="flex items-end gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL or a file served after a check, not by the image optimiser */}
          <img src={value} alt={alt} className="max-h-40 rounded-control" />
          <button type="button" onClick={() => onChange(null)} className="text-text-secondary underline">
            Убрать фото
          </button>
        </div>
      )}
    </div>
  );
}

function Items({ noun, add, items, max, onChange }: { noun: string; add: string; items: LandingItem[]; max: number; onChange: (items: LandingItem[]) => void }) {
  const set = (i: number, part: Partial<LandingItem>) => onChange(items.map((item, n) => (n === i ? { ...item, ...part } : item)));
  return (
    <div className="flex flex-col gap-3">
      {items.map((item, i) => (
        <div key={i} role="group" aria-label={`${noun} ${i + 1}`} className="flex flex-col gap-2 rounded-control bg-surface p-3">
          <span className="text-small font-semibold">
            {noun} {i + 1}
          </span>
          <Line name="Название" value={item.title} onChange={(title) => set(i, { title })} />
          <Text name="Текст" value={item.text} rows={2} onChange={(text) => set(i, { text })} />
          <button type="button" onClick={() => onChange(items.filter((_, n) => n !== i))} className="self-start text-small text-text-secondary underline">
            Убрать
          </button>
        </div>
      ))}
      {items.length < max && (
        <Button variant="secondary" className="self-start" onClick={() => onChange([...items, { title: "", text: "" }])}>
          {add}
        </Button>
      )}
    </div>
  );
}

/**
 * «Лендинг» (#435): the blocks of the landing, «Сохранить черновик»,
 * «Предпросмотр», «Опубликовать» and «Снять с публикации». An empty block is
 * not shown on the page.
 */
export function LandingEditor({ initial, published: initiallyPublished, unpublishedChanges }: { initial: LandingContent; published: boolean; unpublishedChanges: boolean }) {
  const router = useRouter();
  const [content, setContent] = useState<LandingContent>(initial);
  const [published, setPublished] = useState(initiallyPublished);
  const [changed, setChanged] = useState(unpublishedChanges);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  function update<K extends keyof LandingContent>(block: K, part: Partial<LandingContent[K]> | LandingContent[K]) {
    setContent((all) => ({ ...all, [block]: typeof part === "string" ? part : { ...(all[block] as object), ...(part as object) } }));
    setStatus("");
  }
  const photo = (block: LandingPhoto) => (value: string | null) => update(block, { photo: value } as Partial<LandingContent[typeof block]>);

  async function run(action: () => Promise<unknown>, done: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await action();
      setStatus(done);
      return true;
    } catch (cause) {
      setError(message(cause));
      setStatus("");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(): Promise<boolean> {
    const ok = await run(() => routerClient.teacher.landing.save.mutate(content), "Сохранено");
    if (ok) {
      if (published) setChanged(true);
      router.refresh();
    }
    return ok;
  }

  async function publish() {
    // What is on the screen is what gets published.
    if (!(await save())) return;
    if (await run(() => routerClient.teacher.landing.publish.mutate(), "Опубликовано")) {
      setPublished(true);
      setChanged(false);
    }
  }

  async function unpublish() {
    if (await run(() => routerClient.teacher.landing.unpublish.mutate(), "Снято с публикации")) {
      setPublished(false);
      setChanged(false);
    }
  }

  const { header, first, method, about, start, price, final, footer } = content;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-small text-text-secondary">
        {published ? (changed ? "Опубликован, есть неопубликованные правки" : "Опубликован: его видят все по адресу сайта") : "Не опубликован: по адресу сайта открывается вход в кабинет"}
      </p>
      <Block name="Шапка">
        <Line name="Имя" value={header.name} onChange={(name) => update("header", { name })} />
        <Line name="Подпись" value={header.tagline} onChange={(tagline) => update("header", { tagline })} />
      </Block>
      <Block name="Первый экран">
        <Line name="Заголовок" value={first.title} onChange={(title) => update("first", { title })} />
        <Text name="Подзаголовок" value={first.subtitle} onChange={(subtitle) => update("first", { subtitle })} />
        <Line name="Слоган" value={first.slogan} onChange={(slogan) => update("first", { slogan })} />
        <Text name="Полоса доверия" hint="По одному факту в строке" value={first.trust} onChange={(trust) => update("first", { trust })} />
        <Photo alt="Фото первого экрана" value={first.photo} onChange={photo("first")} onError={setError} />
      </Block>
      <Block name="Как я работаю" hint="Карточки «что я делаю → что вы получаете»">
        <Items noun="Карточка" add="Добавить карточку" items={method.cards} max={LANDING_LIMITS.cards} onChange={(cards) => update("method", { cards })} />
      </Block>
      <Block name="Обо мне">
        <Line name="Заголовок" value={about.title} onChange={(title) => update("about", { title })} />
        <Text name="Текст" hint="Абзацы — через пустую строку" rows={6} value={about.text} onChange={(text) => update("about", { text })} />
        <Text name="Факты" hint="По одному факту в строке" value={about.facts} onChange={(facts) => update("about", { facts })} />
        <Photo alt="Фото: обо мне" value={about.photo} onChange={photo("about")} onError={setError} />
      </Block>
      <Block name="Как начать" hint="Шаги по порядку">
        <Items noun="Шаг" add="Добавить шаг" items={start.steps} max={LANDING_LIMITS.steps} onChange={(steps) => update("start", { steps })} />
      </Block>
      <Block name="Цена">
        <Line name="Цена" value={price.amount} onChange={(amount) => update("price", { amount })} />
        <Line name="За что" value={price.unit} onChange={(unit) => update("price", { unit })} />
        <Text name="Рекомендация" rows={2} value={price.recommendation} onChange={(recommendation) => update("price", { recommendation })} />
        <Text name="С чем обычно приходят" hint="По одной цели в строке: «Цель — пояснение»" value={price.goals} onChange={(goals) => update("price", { goals })} />
        <Text name="Что входит" hint="По одному пункту в строке" value={price.included} onChange={(included) => update("price", { included })} />
        <Text name="Про фиксацию цены" rows={2} value={price.fixed} onChange={(fixed) => update("price", { fixed })} />
        <Text name="Удобное время" rows={2} value={price.hours} onChange={(hours) => update("price", { hours })} />
      </Block>
      <Block name="Финальный призыв" hint="Перед ним кнопка «Записаться на бесплатный пробный урок»">
        <Line name="Заголовок" value={final.title} onChange={(title) => update("final", { title })} />
        <Text name="Текст" rows={2} value={final.text} onChange={(text) => update("final", { text })} />
      </Block>
      <Block name="Подвал">
        <Line name="Telegram" value={footer.telegram} onChange={(telegram) => update("footer", { telegram })} />
        <Line name="Instagram" value={footer.instagram} onChange={(instagram) => update("footer", { instagram })} />
        <Line name="Почта" value={footer.email} onChange={(email) => update("footer", { email })} />
      </Block>
      <Block name="Политика обработки данных" hint="Без неё опубликовать нельзя. Абзацы — через пустую строку">
        <Text name="Текст политики" rows={8} max={LANDING_LIMITS.policy} value={content.policy} onChange={(policy) => update("policy", policy)} />
      </Block>
      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-border bg-bg py-3">
        <Button disabled={busy} onClick={() => void save()}>
          Сохранить черновик
        </Button>
        <Link href="/teacher/landing/preview" className="inline-flex h-10 items-center rounded-control border border-border px-4 text-button font-semibold hover:bg-surface">
          Предпросмотр
        </Link>
        <Button variant="secondary" disabled={busy} onClick={() => void publish()}>
          Опубликовать
        </Button>
        {published && (
          <Button variant="secondary" disabled={busy} onClick={() => void unpublish()}>
            Снять с публикации
          </Button>
        )}
        <span role="status" className="text-small text-text-secondary">
          {status}
        </span>
      </div>
      {error && (
        <p role="alert" className="rounded-control bg-danger-bg px-3 py-2 text-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
