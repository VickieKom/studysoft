import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { LandingPage } from "@/components/landing-page";
import { createServerCaller } from "@/server/router";

export const dynamic = "force-dynamic";

// The root (#435): the published landing to anyone; without one, the workspace as before.
export default async function Home() {
  const landing = await createServerCaller(await headers()).landing.published();
  if (!landing) redirect("/teacher");
  return <LandingPage content={landing} />;
}
