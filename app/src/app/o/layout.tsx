import type { ReactNode } from "react";

// The offer's page behind its link (#340): a route tree of its own, read
// only, with nothing of the teacher's workspace or the family's other pages.
export default function OfferLayout({ children }: { children: ReactNode }) {
  return <div className="mx-auto min-h-screen max-w-md px-4 py-8">{children}</div>;
}
