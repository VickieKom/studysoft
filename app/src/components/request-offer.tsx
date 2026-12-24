"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import type { ConvenientTime } from "@/domain/brief";
import { convenientTimeText } from "@/domain/offer";
import { MAX_OFFER_PRICE, MAX_OFFER_SLOT_LENGTH, MAX_OFFER_SLOTS, MAX_OFFER_TEXT_LENGTH, OFFER_STATUS_LABELS, type OfferStatus } from "@/domain/requests";
import { type Level, LEVELS } from "@/domain/student";
import { Button } from "./button";
import { RequestBrief } from "./request-brief";
import { routerClient } from "./router-client";

const field = "h-10 rounded-control border border-border bg-bg px-3";
const area = "rounded-control border border-border bg-bg px-3 py-2";
const label = "flex flex-col gap-1 text-small";

type Brief = Parameters<typeof RequestBrief>[0]["brief"];
type Offer = {
  noticed: string | null;
  level: Level | null;
  plan: string | null;
  price: number | null;
  priceNote: string | null;
  slots: string[];
  status: OfferStatus;
  saved: boolean;
};

/** The request's «Бриф» and, while the request is open, its «Оффер», which shows the brief's «Удобное время» as it is filled in (#340). */
export function BriefAndOffer({ requestId, brief, offer, open }: { requestId: string; brief: Brief; offer: Offer; open: boolean }) {
  const [time, setTime] = useState<ConvenientTime>(brief.convenientTime);
  const onTime = useCallback((next: ConvenientTime) => setTime(next), []);
  return (
    <>
      <RequestBrief requestId={requestId} brief={brief} onTime={onTime} />
      {open && <RequestOffer requestId={requestId} offer={offer} familyTime={time} />}
    </>
  );
}

const message = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : "Не получилось. Попробуйте ещё раз");

/**
 * «Оффер» (#340): what the teacher noticed, the level, the plan, the price
 * with its note, the slots she proposes. Before the first save the level is
 * the intro's and the price and its note come from «Настройки».
 * «Ссылка на оффер» and «Текст для мессенджера» copy it and send it.
 */
function RequestOffer({ requestId, offer, familyTime }: { requestId: string; offer: Offer; familyTime: ConvenientTime }) {
  const router = useRouter();
  const [noticed, setNoticed] = useState(offer.noticed ?? "");
  // Untouched, the level follows the saved offer or the intro's «Итог вводного».
  const [level, setLevel] = useState<Level | "" | null>(null);
  const [plan, setPlan] = useState(offer.plan ?? "");
  const [price, setPrice] = useState(offer.price === null ? "" : String(offer.price));
  const [priceNote, setPriceNote] = useState(offer.priceNote ?? "");
  const [slots, setSlots] = useState<string[]>(offer.slots);
  const [slot, setSlot] = useState("");
  const [status, setStatus] = useState<OfferStatus>(offer.status);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "copied" | "failed">("idle");
  const [error, setError] = useState<string | null>(null);
  const shownLevel = level ?? offer.level ?? "";
  const time = convenientTimeText(familyTime);

  async function save(): Promise<boolean> {
    const parsed = price.trim() === "" ? null : Number(price);
    if (parsed !== null && (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_OFFER_PRICE)) {
      setError("Цена — целое число рублей");
      return false;
    }
    setState("saving");
    setError(null);
    try {
      await routerClient.teacher.requests.saveOffer.mutate({ id: requestId, noticed, level: shownLevel || null, plan, price: parsed, priceNote, slots });
      setState("saved");
      return true;
    } catch (cause) {
      setState("failed");
      setError(message(cause));
      return false;
    }
  }

  // The parent gets the offer on the screen: an edit not yet saved is saved first.
  async function copy(what: "url" | "text") {
    if (!(await save())) return;
    try {
      const sent = await routerClient.teacher.requests.sendOffer.mutate({ id: requestId });
      await navigator.clipboard.writeText(sent[what]);
      if (status === "draft") setStatus("sent");
      setState("copied");
      router.refresh();
    } catch (cause) {
      setState("failed");
      setError(message(cause));
    }
  }

  async function changeStatus(next: Exclude<OfferStatus, "draft">) {
    setError(null);
    try {
      await routerClient.teacher.requests.setOfferStatus.mutate({ id: requestId, status: next });
      setStatus(next);
    } catch (cause) {
      setError(message(cause));
    }
  }

  return (
    <section aria-label="Оффер" className="flex flex-col gap-3 rounded-card border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-h3 font-semibold">Оффер</h2>
        {status === "draft" ? (
          <span className="text-small text-text-secondary">Статус: {OFFER_STATUS_LABELS.draft}</span>
        ) : (
          <label className="flex items-center gap-2 text-small">
            Статус оффера
            <select value={status} onChange={(event) => void changeStatus(event.target.value as Exclude<OfferStatus, "draft">)} className={field}>
              {(["sent", "accepted", "declined"] as const).map((s) => (
                <option key={s} value={s}>
                  {OFFER_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div role="group" aria-label="Удобное время семьи" className="rounded-control bg-surface px-3 py-2 text-small">
        <span className="text-text-secondary">Удобное время семьи: </span>
        {time || "в брифе не указано"}
      </div>
      <label className={label}>
        Что я заметила
        <textarea value={noticed} maxLength={MAX_OFFER_TEXT_LENGTH} rows={3} onChange={(event) => setNoticed(event.target.value)} className={area} />
      </label>
      <label className={label}>
        Уровень
        <select value={shownLevel} onChange={(event) => setLevel(event.target.value as Level | "")} className={`${field} self-start`}>
          <option value="">—</option>
          {LEVELS.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        План
        <textarea value={plan} maxLength={MAX_OFFER_TEXT_LENGTH} rows={3} onChange={(event) => setPlan(event.target.value)} className={area} />
      </label>
      <label className={label}>
        Цена занятия
        <input inputMode="numeric" value={price} onChange={(event) => setPrice(event.target.value)} className={`${field} w-40`} />
      </label>
      <label className={label}>
        Про фиксацию цены
        <textarea value={priceNote} maxLength={MAX_OFFER_TEXT_LENGTH} rows={2} onChange={(event) => setPriceNote(event.target.value)} className={area} />
      </label>
      <div className="flex flex-col gap-2 text-small">
        <span>Время, которое я предлагаю</span>
        {slots.length > 0 && (
          <ul className="flex flex-col gap-1">
            {slots.map((s, i) => (
              <li key={`${s}-${i}`} className="flex items-center gap-2">
                <span>{s}</span>
                <button type="button" onClick={() => setSlots((all) => all.filter((_, n) => n !== i))} className="text-text-secondary underline">
                  Убрать
                </button>
              </li>
            ))}
          </ul>
        )}
        {slots.length < MAX_OFFER_SLOTS && (
          <div className="flex flex-wrap items-end gap-2">
            <label className={label}>
              Новый слот
              <input value={slot} maxLength={MAX_OFFER_SLOT_LENGTH} placeholder="вторник 17:00" onChange={(event) => setSlot(event.target.value)} className={field} />
            </label>
            <Button
              variant="secondary"
              disabled={slot.trim() === ""}
              onClick={() => {
                setSlots((all) => [...all, slot.trim()]);
                setSlot("");
              }}
            >
              Добавить слот
            </Button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={state === "saving"} onClick={() => void save()}>
          Сохранить оффер
        </Button>
        <Button variant="secondary" disabled={state === "saving"} onClick={() => void copy("url")}>
          Ссылка на оффер
        </Button>
        <Button variant="secondary" disabled={state === "saving"} onClick={() => void copy("text")}>
          Текст для мессенджера
        </Button>
        <span role="status" className="text-small text-text-secondary">
          {state === "saved" ? "Сохранено" : state === "copied" ? "Скопировано" : ""}
        </span>
      </div>
      {error && (
        <p role="alert" className="rounded-control bg-danger-bg px-3 py-2 text-small text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * «Стал учеником» (#340): the student's card, filled in from the request and
 * its brief, opens at once. When neither the offer nor the intro has a level,
 * it is asked for first (product owner, 2026-11-29).
 */
export function BecomeStudent({ requestId, knownLevel }: { requestId: string; knownLevel: Level | null }) {
  const router = useRouter();
  const [level, setLevel] = useState<Level | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function become() {
    setBusy(true);
    setError(null);
    try {
      const { studentId } = await routerClient.teacher.requests.becomeStudent.mutate({ id: requestId, ...(level ? { level } : {}) });
      router.push(`/teacher/students/${studentId}`);
    } catch (cause) {
      setBusy(false);
      setError(message(cause));
    }
  }

  return (
    <div role="group" aria-label="Стал учеником" className="flex flex-wrap items-end gap-3">
      {!knownLevel && (
        <label className={label}>
          Уровень
          <select value={level} onChange={(event) => setLevel(event.target.value as Level | "")} className={field}>
            <option value="">—</option>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
      )}
      <Button disabled={busy || (!knownLevel && !level)} onClick={() => void become()}>
        Стал учеником
      </Button>
      {error && (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
