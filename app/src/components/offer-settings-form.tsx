"use client";

import { useState } from "react";
import { MAX_OFFER_PRICE, MAX_OFFER_TEXT_LENGTH, MAX_PARENT_CONTACT_LENGTH } from "@/domain/requests";
import { Button } from "./button";
import { routerClient } from "./router-client";

const field = "h-10 rounded-control border border-border bg-bg px-3";
const label = "flex flex-col gap-1 text-small";

type Settings = { price: number | null; priceNote: string | null; parentContact: string | null };

/**
 * «Оффер» in «Настройки» (#340): the price of a lesson, the note on fixing it
 * and the contact parents write to with «Написать» on the offer's page; each
 * new offer starts from them. Its button is «Сохранить оффер», apart from the
 * page's «Сохранить».
 */
export function OfferSettingsForm({ settings }: { settings: Settings }) {
  const [price, setPrice] = useState(settings.price === null ? "" : String(settings.price));
  const [priceNote, setPriceNote] = useState(settings.priceNote ?? "");
  const [parentContact, setParentContact] = useState(settings.parentContact ?? "");
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const parsed = price.trim() === "" ? null : Number(price);
    if (parsed !== null && (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_OFFER_PRICE)) {
      setError("Цена — целое число рублей");
      return;
    }
    setState("saving");
    setError(null);
    try {
      await routerClient.teacher.requests.saveOfferSettings.mutate({ price: parsed, priceNote, parentContact });
      setState("saved");
    } catch {
      setState("failed");
      setError("Не сохранилось. Попробуйте ещё раз");
    }
  }

  return (
    <section aria-label="Оффер" className="flex flex-col gap-3">
      <h2 className="text-h3 font-semibold">Оффер</h2>
      <p className="text-small text-text-secondary">С этого начинается каждый новый оффер; в конкретном оффере можно поменять.</p>
      <label className={label}>
        Цена занятия
        <input inputMode="numeric" value={price} onChange={(event) => setPrice(event.target.value)} className={`${field} w-40`} />
      </label>
      <label className={label}>
        Про фиксацию цены
        <textarea value={priceNote} maxLength={MAX_OFFER_TEXT_LENGTH} rows={2} onChange={(event) => setPriceNote(event.target.value)} className="rounded-control border border-border bg-bg px-3 py-2" />
      </label>
      <label className={label}>
        Контакт для родителей
        <input value={parentContact} maxLength={MAX_PARENT_CONTACT_LENGTH} placeholder="https://t.me/…" onChange={(event) => setParentContact(event.target.value)} className={field} />
      </label>
      <div className="flex items-center gap-3">
        <Button disabled={state === "saving"} onClick={() => void save()}>
          Сохранить оффер
        </Button>
        <span role="status" className="text-small text-text-secondary">
          {state === "saved" && "Сохранено"}
        </span>
      </div>
      {error && (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
