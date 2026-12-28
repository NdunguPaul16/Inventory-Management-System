import {
  moneyLabels,
  reportLabels,
  reportTitles,
  type ReportQuery,
  type ReportRow,
  type ReportTotals,
  type TradingReport,
} from '@ims/shared';
import { filters, guidance, kes, localTime, range, scope } from './metrics';
import { ExperienceDetails } from '../../components/Experience';
import { useExperience } from '../../components/experience-context';

function Measures({
  amounts,
  unit,
  money,
  margin,
}: Pick<ReportRow, 'amounts' | 'unit' | 'money' | 'margin'>) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      {Object.entries(amounts).map(([key, v]) => (
        <div key={key}>
          <dt className="text-slate-600">{reportLabels[key as keyof typeof reportLabels]}</dt>
          <dd className="font-semibold tabular-nums">
            {v} {unit}
          </dd>
        </div>
      ))}
      {Object.entries(money ?? {}).map(([key, v]) => (
        <div key={key}>
          <dt className="text-slate-600">{moneyLabels[key as keyof typeof moneyLabels]}</dt>
          <dd className="font-semibold tabular-nums">{kes(v)}</dd>
        </div>
      ))}
      {margin && (
        <div>
          <dt>Provisional margin</dt>
          <dd className="font-semibold">{margin}</dd>
        </div>
      )}
    </dl>
  );
}
function Subtotal({ t, title }: { t: ReportTotals; title: string }) {
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">
        {title} · {t.count} {t.count === 1 ? 'row' : 'rows'}
      </h3>
      {t.units.map((u) => (
        <Measures key={u.unit} {...u} />
      ))}
      {t.money && <Measures amounts={{}} unit="" money={t.money} />}
    </div>
  );
}
export function Presentation({
  result: r,
  query: q,
  drill,
}: {
  result: TradingReport;
  query: ReportQuery;
  drill?: (sku: string) => void;
}) {
  const { advanced } = useExperience();
  return (
    <article
      className={
        'min-w-0 space-y-4 [overflow-wrap:anywhere]' +
        (advanced && drill
          ? ' [&_dl]:grid [&_dl]:grid-cols-2 sm:[&_dl]:grid-cols-3 xl:[&_dl]:grid-cols-4'
          : '')
      }
    >
      <header className="space-y-1">
        <h2 className="text-lg font-semibold">
          {reportTitles[r.kind]} · {r.warehouse.name} ({r.warehouse.code})
        </h2>
        <p className="text-sm text-slate-600">
          {range(q)} · Generated {localTime(r.generatedAt)}
        </p>
        <p className="text-sm">{filters(q)}</p>
        <p className="text-sm">{guidance[r.kind]}</p>
        <p role="status" className="font-medium">
          {scope(r)}
        </p>
      </header>
      {!r.data.length ? (
        <p className="rounded-lg bg-slate-50 p-4">
          No matching records here. Check the warehouse or clear filters.
        </p>
      ) : (
        <>
          <div className="space-y-3 rounded-xl border border-blue-100 bg-blue-50 p-4">
            <Subtotal t={r.total} title="All matching rows" />
            {r.shown.count !== r.total.count && <Subtotal t={r.shown} title="This page only" />}
          </div>
          <ol className="divide-y divide-slate-200 rounded-xl border border-slate-200">
            {r.data.map((x, i) => {
              const extra = (
                <div className="space-y-1 py-2 text-sm">
                  {x.detail && <p>{x.detail}</p>}
                  {x.tracking && <p>Tracking · {x.tracking}</p>}
                  {drill && (
                    <button
                      type="button"
                      className="min-h-11 font-medium text-blue-800 underline"
                      onClick={() => drill(x.sku)}
                    >
                      Filter to {x.sku}
                    </button>
                  )}
                </div>
              );
              return (
                <li className="space-y-2 p-4 print:break-inside-avoid" key={x.ref + '-' + i}>
                  <div className="flex flex-wrap justify-between gap-2">
                    <h3 className="font-semibold">
                      {x.name} · {x.sku}
                    </h3>
                    <span
                      className={
                        'rounded-md px-2 py-1 text-sm font-medium ' +
                        (x.status === 'Low stock' || (x.amounts.held && x.amounts.held !== '0')
                          ? 'bg-amber-100 text-amber-950'
                          : 'bg-slate-100 text-slate-800')
                      }
                    >
                      {x.status}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600">
                    {[
                      x.ref !== x.sku && x.ref,
                      x.party,
                      x.at && localTime(x.at),
                      !Object.keys(x.amounts).length && x.unit,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <Measures {...x} />
                  {drill ? (
                    <ExperienceDetails title={'Details and tracking · ' + x.ref}>
                      {extra}
                    </ExperienceDetails>
                  ) : (
                    extra
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </article>
  );
}
