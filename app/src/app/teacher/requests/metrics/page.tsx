import Link from "next/link";
import { FUNNEL_STEP_LABELS } from "@/domain/funnel-metrics";
import { formatMoney } from "@/domain/payments";
import { DECLINE_REASON_LABELS, REQUEST_SOURCE_LABELS } from "@/domain/requests";
import { teacherCaller } from "../../caller";

export const metadata = { title: "Метрики — StudySoft" };

type Props = { searchParams: Promise<{ from?: string; to?: string }> };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const field = "h-10 rounded-control border border-border bg-bg px-3";

type Metrics = Awaited<ReturnType<Awaited<ReturnType<typeof teacherCaller>>["caller"]["teacher"]["requests"]["metrics"]>>;

/** One funnel as a table: each step's requests and the conversion from the step before. */
function FunnelTable({ caption, funnel }: { caption: string; funnel: Metrics["funnel"] }) {
  return (
    <table aria-label={caption} className="w-full max-w-lg text-small">
      <thead>
        <tr className="text-left text-text-secondary">
          <th scope="col" className="py-1 font-normal">
            Этап
          </th>
          <th scope="col" className="py-1 font-normal">
            Заявок
          </th>
          <th scope="col" className="py-1 font-normal">
            Конверсия
          </th>
        </tr>
      </thead>
      <tbody>
        {funnel.map((s) => (
          <tr key={s.step} className="border-t border-border">
            <th scope="row" className="py-1 text-left font-normal">
              {FUNNEL_STEP_LABELS[s.step]}
            </th>
            <td className="py-1 font-semibold">{s.count}</td>
            <td className="py-1 text-text-secondary">{s.conversion === null ? "—" : `${s.conversion}%`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * «Метрики» of finding students (#341), for a period, this month by default:
 * the requests of the period by their date and how far each went, the same
 * by source, the reasons of declines, and the payments of the period by the
 * source of each student's request. A GET form keeps the period in the address.
 */
export default async function MetricsPage({ searchParams }: Props) {
  const { caller } = await teacherCaller();
  const { today } = await caller.teacher.requests.list();
  const params = await searchParams;
  const from = params.from && ISO_DATE.test(params.from) ? params.from : `${today.slice(0, 8)}01`;
  const to = params.to && ISO_DATE.test(params.to) && params.to >= from ? params.to : from > today ? from : today;
  const metrics = await caller.teacher.requests.metrics({ from, to });

  return (
    <main className="flex flex-col gap-6">
      <p>
        <Link href="/teacher/requests" className="text-small text-green-600 hover:text-green-700">
          ← Привлечение клиентов
        </Link>
      </p>
      <h1 className="text-h1 font-bold">Метрики</h1>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-small">
          С
          <input type="date" name="from" defaultValue={from} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-small">
          По
          <input type="date" name="to" defaultValue={to} className={field} />
        </label>
        <button type="submit" className="inline-flex h-10 items-center rounded-control bg-green-600 px-4 text-button font-semibold text-on-accent hover:bg-green-700">
          Показать
        </button>
      </form>
      <p className="text-small text-text-secondary">Заявки — по дате заявки; этап — самый дальний, до которого заявка дошла, даже если потом был отказ. Оплаты — сделанные в этот период.</p>

      <section aria-label="Воронка" className="flex flex-col gap-3 rounded-card border border-border p-4">
        <h2 className="text-h3 font-semibold">Воронка</h2>
        <FunnelTable caption="Все источники" funnel={metrics.funnel} />
      </section>

      <section aria-label="По источникам" className="flex flex-col gap-3 rounded-card border border-border p-4">
        <h2 className="text-h3 font-semibold">По источникам</h2>
        {metrics.bySource.length === 0 ? (
          <p className="text-small text-text-secondary">Заявок за период нет</p>
        ) : (
          metrics.bySource.map((s) => (
            <div key={s.source} className="flex flex-col gap-1">
              <h3 className="font-semibold">{REQUEST_SOURCE_LABELS[s.source]}</h3>
              <FunnelTable caption={REQUEST_SOURCE_LABELS[s.source]} funnel={s.funnel} />
            </div>
          ))
        )}
      </section>

      <section aria-label="Отказы" className="flex flex-col gap-3 rounded-card border border-border p-4">
        <h2 className="text-h3 font-semibold">Отказы</h2>
        {metrics.declines.length === 0 ? (
          <p className="text-small text-text-secondary">Отказов нет</p>
        ) : (
          <ul className="flex flex-col gap-1 text-small">
            {metrics.declines.map((d) => (
              <li key={d.reason}>
                {DECLINE_REASON_LABELS[d.reason]} — <span className="font-semibold">{d.count}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Деньги по источникам" className="flex flex-col gap-3 rounded-card border border-border p-4">
        <h2 className="text-h3 font-semibold">Деньги по источникам</h2>
        {metrics.payments.length === 0 ? (
          <p className="text-small text-text-secondary">Оплат за период нет</p>
        ) : (
          <ul className="flex flex-col gap-1 text-small">
            {metrics.payments.map((p) => (
              <li key={`${p.source ?? "none"}-${p.currency}`}>
                {p.source ? REQUEST_SOURCE_LABELS[p.source] : "Без источника"} — <span className="font-semibold">{formatMoney(p.amountMinor, p.currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
