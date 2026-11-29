"use client";

import { useEffect, useState } from "react";
import { priceLine } from "@/domain/offer";
import { routerClient } from "./router-client";

type Offer = Awaited<ReturnType<typeof routerClient.offers.view.mutate>>;

/** Kept for the tab, so a reload of the clean address still shows the offer. */
const TOKEN_KEY = "studysoft:offer";

function readToken(): string {
  const fromHash = window.location.hash.slice(1);
  if (fromHash) {
    try {
      sessionStorage.setItem(TOKEN_KEY, fromHash);
    } catch {
      // Storage is off: a reload asks for the link again.
    }
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    return fromHash;
  }
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

/**
 * The offer for the parent (#340): what the teacher noticed, the level, the
 * plan, the price with its note, the slots she proposes, and «Написать» to
 * her. Read only. The token travels in the fragment and is removed from the
 * address once read; a closed or unknown link shows «Ссылка больше не действует».
 */
export function OfferPage() {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    const token = readToken();
    if (!token) {
      void Promise.resolve().then(() => setGone(true));
      return;
    }
    routerClient.offers.view.mutate({ token }).then(setOffer, () => setGone(true));
  }, []);

  if (gone) {
    return (
      <main className="flex min-h-[60vh] flex-col items-center justify-center gap-2 text-center">
        <h1 className="text-h2 font-bold">Ссылка больше не действует</h1>
        <p className="text-text-secondary">Попросите учителя прислать новую ссылку</p>
      </main>
    );
  }
  if (!offer) {
    return (
      <p role="status" className="text-center text-text-secondary">
        Открываем…
      </p>
    );
  }
  const contactHref = offer.contact && /^(https?:|mailto:|tel:)/.test(offer.contact) ? offer.contact : null;
  return (
    <main className="flex flex-col gap-5">
      <h1 className="text-h1 font-bold">Предложение по занятиям — {offer.firstName}</h1>
      {offer.noticed && (
        <section className="flex flex-col gap-1">
          <h2 className="text-small font-semibold text-text-secondary">Что я заметила</h2>
          <p className="whitespace-pre-line">{offer.noticed}</p>
        </section>
      )}
      {offer.level && (
        <section className="flex flex-col gap-1">
          <h2 className="text-small font-semibold text-text-secondary">Уровень</h2>
          <p>{offer.level}</p>
        </section>
      )}
      {offer.plan && (
        <section className="flex flex-col gap-1">
          <h2 className="text-small font-semibold text-text-secondary">План</h2>
          <p className="whitespace-pre-line">{offer.plan}</p>
        </section>
      )}
      {(offer.price !== null || offer.priceNote) && (
        <section className="flex flex-col gap-1 rounded-card border border-border p-4">
          <h2 className="text-small font-semibold text-text-secondary">Цена</h2>
          {offer.price !== null && <p className="text-h3 font-semibold">{priceLine(offer.price)}</p>}
          {offer.priceNote && <p className="whitespace-pre-line text-small">{offer.priceNote}</p>}
        </section>
      )}
      {offer.slots.length > 0 && (
        <section className="flex flex-col gap-1">
          <h2 className="text-small font-semibold text-text-secondary">Время, которое я предлагаю</h2>
          <ul className="flex flex-col gap-1">
            {offer.slots.map((slot, i) => (
              <li key={`${slot}-${i}`}>{slot}</li>
            ))}
          </ul>
        </section>
      )}
      {offer.contact &&
        (contactHref ? (
          <a href={contactHref} className="inline-flex h-11 items-center justify-center self-start rounded-control bg-green-600 px-5 font-semibold text-on-accent hover:bg-green-700">
            Написать
          </a>
        ) : (
          <p>
            Написать: <span className="font-semibold">{offer.contact}</span>
          </p>
        ))}
    </main>
  );
}
