import { formatMoney } from "@/lib/rebate-format";

/**
 * MOCKUP: a member's projected rebates for the year. Sample numbers only,
 * until My Rebates is built on published supplier reports.
 */
type Row = {
  supplier: string;
  ytd: number;
  projected: number;
  rate: string;
  rebate: number;
  /** Group tiers: where the whole group is headed. */
  group?: { pace: number; nextAt: number; nextRate: string };
  note?: string;
};

const SAMPLE: Row[] = [
  { supplier: "Texcel", ytd: 182400, projected: 243200, rate: "5–6% by division", rebate: 13860, note: "Industrial 5% · Hydraulic 6% · Flat goods 6%" },
  { supplier: "Dixon", ytd: 64300, projected: 85700, rate: "1.5%", rebate: 1286, group: { pace: 2_790_000, nextAt: 2_750_000, nextRate: "1.5%" } },
  { supplier: "Thermoid", ytd: 41200, projected: 54900, rate: "—", rebate: 0, group: { pace: 1_754_000, nextAt: 1_900_000, nextRate: "1%" } },
  { supplier: "Gasket Resources", ytd: 38900, projected: 51900, rate: "—", rebate: 0, group: { pace: 1_703_000, nextAt: 2_100_000, nextRate: "2%" } },
  { supplier: "Global O-Ring", ytd: 12600, projected: 16800, rate: "4%", rebate: 672, group: { pace: 433_000, nextAt: 500_000, nextRate: "5%" } },
  { supplier: "Rawhide Fire Hose", ytd: 9800, projected: 13100, rate: "2%", rebate: 262 },
];

/** Projected rebates are shown at 80% of the calculated amount. */
export const PROJECTION_FACTOR = 0.8;
const shown = (n: number) => Math.round(n * PROJECTION_FACTOR);

export function RebateProjection() {
  const total = SAMPLE.reduce((s, r) => s + shown(r.rebate), 0);
  const purchases = SAMPLE.reduce((s, r) => s + r.projected, 0);
  return (
    <section className="card p-0" aria-label="Projected rebates">
      <div className="flex flex-wrap items-end justify-between gap-4 px-6 pb-4 pt-5">
        <div>
          <span className="pill bg-amber-100 text-amber-900">Mockup: sample numbers</span>
          <h2 className="mt-2 font-display text-xl font-extrabold">Your projected 2026 rebates</h2>
          <p className="mt-1 text-sm text-muted">At your current pace, from suppliers&apos; published reports through September.</p>
        </div>
        <div className="text-right">
          <div className="font-display text-4xl font-black tabular-nums text-green-700">{formatMoney(total)}</div>
          <div className="text-sm text-muted">on {formatMoney(purchases)} projected purchases</div>
        </div>
      </div>
      <table className="w-full text-left">
        <thead className="table-head">
          <tr>
            <th className="px-6 py-3">Supplier</th>
            <th className="px-3 py-3 text-right">Purchases so far</th>
            <th className="px-3 py-3 text-right">Projected for the year</th>
            <th className="px-3 py-3">Rebate rate</th>
            <th className="px-6 py-3 text-right">Projected rebate</th>
          </tr>
        </thead>
        <tbody className="table-body">
          {SAMPLE.map((r) => (
            <tr key={r.supplier}>
              <td className="px-6 py-3">
                <div className="font-semibold">{r.supplier}</div>
                {r.note && <div className="text-xs text-muted">{r.note}</div>}
                {r.group && <GroupPace {...r.group} />}
              </td>
              <td className="px-3 py-3 text-right tabular-nums">{formatMoney(r.ytd)}</td>
              <td className="px-3 py-3 text-right tabular-nums">{formatMoney(r.projected)}</td>
              <td className="px-3 py-3 text-sm">{r.rate}</td>
              <td className="px-6 py-3 text-right font-semibold tabular-nums">{r.rebate ? formatMoney(shown(r.rebate)) : <span className="font-normal text-muted">Not yet</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-4 text-sm text-muted">
        <span>Group tiers depend on the whole group&apos;s purchases; your share follows your own purchases. Projections assume the rest of the year continues at the current pace, and projected rebates are shown at 80% of the calculated amount.</span>
      </div>
    </section>
  );
}

function GroupPace({ pace, nextAt, nextRate }: { pace: number; nextAt: number; nextRate: string }) {
  const reached = pace >= nextAt;
  const pct = Math.min(100, Math.round((pace / nextAt) * 100));
  return (
    <div className="mt-1.5 max-w-xs">
      <div className="h-1.5 overflow-hidden rounded-full bg-mist">
        <div className={`h-full rounded-full ${reached ? "bg-green-600" : "bg-ragco-blue"}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1 text-xs text-muted">
        {reached
          ? `Group on pace for ${formatMoney(pace)}: ${nextRate} tier reached`
          : `Group on pace for ${formatMoney(pace)} · ${formatMoney(nextAt - pace)} more for ${nextRate}`}
      </div>
    </div>
  );
}
