import Link from "next/link";
import { ClientRequests } from "@/components/client-requests";
import { teacherCaller } from "../caller";

export const metadata = { title: "Привлечение клиентов — StudySoft" };

/**
 * «Привлечение клиентов» (#337): the requests of families who may become
 * students, by stage, from «Заявка» to «Отказ». The intro lesson (#338), the
 * brief (#339) and the offer (#340) on each request's page; «Метрики» (#341).
 */
export default async function RequestsPage() {
  const { caller } = await teacherCaller();
  const { requests, today } = await caller.teacher.requests.list();
  return (
    <main className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-h1 font-bold">Привлечение клиентов</h1>
        <Link href="/teacher/requests/metrics" className="text-small text-green-600 hover:text-green-700">
          Метрики
        </Link>
      </div>
      <ClientRequests requests={requests} today={today} />
    </main>
  );
}
