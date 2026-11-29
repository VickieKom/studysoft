import { OfferPage } from "@/components/offer-page";

export const metadata = { title: "Предложение по занятиям — StudySoft" };

/** The offer for the parent, by its link (#340): read only; the token is read in the browser. */
export default function OfferRoute() {
  return <OfferPage />;
}
