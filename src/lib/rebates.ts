// The rebate math for My Rebates and the admin group view. Pure functions:
// given a program, its tiers and the purchases that count, work out where the
// group (or each member) stands now and at the current buying pace.

export type RebateMethod = "flat" | "tiers_all" | "tiers_marginal" | "growth_rate_all" | "growth_dollars" | "growth_amount" | "reported";
export type RebateBasis = "group" | "member";

export type RebateProgram = {
  id: string;
  supplierId: string;
  name: string;
  periodStart: string; // YYYY-MM-DD
  periodEnd: string;
  method: RebateMethod;
  basis: RebateBasis;
  productLines: string[] | null;
  tierLines: string[] | null;
  minShareOfPrior: number | null;
  baselineAmount: number | null;
  /** Who the supplier pays: Ragco, or each member directly (still tracked). */
  paidTo: "ragco" | "members";
  tiers: { threshold: number; rate: number }[];
};

/** One purchase line: a member's (or the group's, when companyId is null) spend over a period. */
export type PurchaseLine = {
  companyId: string | null;
  productLine: string | null;
  periodStart: string;
  periodEnd: string;
  amount: number;
  /** A rebate the supplier states for this line, for "reported" programs. */
  reportedRebate?: number | null;
};

export type Standing = {
  /** Qualifying purchases so far in the program period. */
  ytd: number;
  /** The same months of the year before (or the baseline, scaled to those months). */
  priorSamePeriod: number | null;
  /** The whole prior period (or the baseline). */
  priorFull: number | null;
  /** Full-period total at the current pace. */
  projected: number;
  /** Rate and rebate on purchases so far / at the current pace. */
  rateNow: number;
  rebateNow: number;
  rateProjected: number;
  rebateProjected: number;
  /** Whether a minimum (share of last year) is met at the current pace. */
  qualifies: boolean;
  /** What to aim for: the next tier above the projected total, if any. */
  nextTier: { threshold: number; rate: number; dollarsNeeded: number; extraRebate: number } | null;
};

export type ProgramResult = {
  program: RebateProgram;
  /** How far through the period the data runs (0..1), and to which day. */
  elapsed: number;
  dataThrough: string | null;
  group: Standing;
  /** Each member's share. For group programs, in proportion to their purchases. */
  members: Map<string, Standing & { share: number }>;
};

const DAY = 86_400_000;
const toTime = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const days = (from: string, to: string) => Math.round((toTime(to) - toTime(from)) / DAY) + 1;
const toDay = (t: number) => new Date(t).toISOString().slice(0, 10);
export const shiftYear = (d: string, years: number) => `${+d.slice(0, 4) + years}${d.slice(4)}`.replace(/-02-29$/, "-02-28");

/** The part of a line inside [from, to], pro rata by days (a Jan–Sep total counts 3/9 toward Q3). */
export function amountWithin(line: PurchaseLine, from: string, to: string) {
  const start = Math.max(toTime(line.periodStart), toTime(from));
  const end = Math.min(toTime(line.periodEnd), toTime(to));
  if (end < start) return 0;
  const overlap = Math.round((end - start) / DAY) + 1;
  return (line.amount * overlap) / days(line.periodStart, line.periodEnd);
}

const lineCounts = (lines: string[] | null, line: string | null) =>
  !lines || lines.length === 0 || (line != null && lines.some((l) => l.toLowerCase() === line.toLowerCase()));

/** The highest tier at or below a value (tiers sorted by threshold). */
function tierFor(tiers: RebateProgram["tiers"], value: number) {
  let hit: RebateProgram["tiers"][number] | null = null;
  for (const t of tiers) if (value >= t.threshold) hit = t;
  return hit;
}

/** Rebate for one amount under a program. `tierAmount` decides the tier where that differs (APG). */
export function rebateFor(
  program: Pick<RebateProgram, "method" | "tiers">,
  amount: number,
  opts: { tierAmount?: number; baseline?: number | null } = {},
): { rate: number; rebate: number } {
  const tiers = [...program.tiers].sort((a, b) => a.threshold - b.threshold);
  if (amount <= 0 || tiers.length === 0) return { rate: 0, rebate: 0 };
  switch (program.method) {
    case "reported":
      return { rate: 0, rebate: 0 }; // worked out from the report's own figures
    case "flat": {
      const rate = tiers[0].rate;
      return { rate, rebate: amount * rate };
    }
    case "tiers_all": {
      const rate = tierFor(tiers, opts.tierAmount ?? amount)?.rate ?? 0;
      return { rate, rebate: amount * rate };
    }
    case "tiers_marginal": {
      let rebate = 0;
      tiers.forEach((t, i) => {
        const top = i + 1 < tiers.length ? tiers[i + 1].threshold : Infinity;
        rebate += Math.max(0, Math.min(amount, top) - t.threshold) * t.rate;
      });
      return { rate: amount ? rebate / amount : 0, rebate };
    }
    case "growth_amount": {
      // Texcel: the amount of growth decides the rate, paid on the growth only.
      const growth = amount - (opts.baseline ?? 0);
      if (!opts.baseline || growth <= 0) return { rate: 0, rebate: 0 };
      const rate = tierFor(tiers, growth)?.rate ?? 0;
      return { rate, rebate: growth * rate };
    }
    case "growth_rate_all":
    case "growth_dollars": {
      const base = opts.baseline;
      if (!base || base <= 0) {
        // No history: only a tier open to any growth ("from dollar one") applies.
        const open = tiers.filter((t) => t.threshold <= -1 + 1e-9).at(-1);
        if (!open) return { rate: 0, rebate: 0 };
        return { rate: open.rate, rebate: program.method === "growth_rate_all" ? amount * open.rate : 0 };
      }
      const growth = amount / base - 1;
      const rate = tierFor(tiers, growth)?.rate ?? 0;
      return program.method === "growth_rate_all"
        ? { rate, rebate: amount * rate }
        : { rate, rebate: Math.max(0, amount - base) * rate };
    }
  }
}

function standing(
  program: RebateProgram,
  lines: PurchaseLine[],
  dataThrough: string | null,
  elapsed: number,
): Standing {
  const { periodStart: from, periodEnd: to } = program;
  const through = dataThrough ?? from;
  const counted = lines.filter((l) => lineCounts(program.productLines, l.productLine));
  const tierOnly = program.tierLines ? lines.filter((l) => lineCounts(program.tierLines, l.productLine)) : null;
  const sum = (ls: PurchaseLine[], a: string, b: string) => ls.reduce((n, l) => n + amountWithin(l, a, b), 0);

  const ytd = dataThrough ? sum(counted, from, through) : 0;
  const tierYtd = tierOnly && dataThrough ? sum(tierOnly, from, through) : null;
  const pace = elapsed > 0 ? 1 / elapsed : 0;
  const projected = ytd * pace;
  const tierProjected = tierYtd != null ? tierYtd * pace : undefined;

  let priorFull: number | null = null;
  let priorSamePeriod: number | null = null;
  if (program.baselineAmount != null) {
    priorFull = program.baselineAmount;
    priorSamePeriod = program.baselineAmount * elapsed;
  } else {
    const pf = sum(counted, shiftYear(from, -1), shiftYear(to, -1));
    if (pf > 0) {
      priorFull = pf;
      priorSamePeriod = sum(counted, shiftYear(from, -1), shiftYear(through, -1));
    }
  }

  const qualifies = program.minShareOfPrior == null || priorFull == null || projected >= program.minShareOfPrior * priorFull;
  const qualifiesNow = program.minShareOfPrior == null || priorSamePeriod == null || ytd >= program.minShareOfPrior * priorSamePeriod;

  let now = rebateFor(program, ytd, { tierAmount: tierYtd ?? undefined, baseline: priorSamePeriod });
  let proj = rebateFor(program, projected, { tierAmount: tierProjected, baseline: priorFull });
  if (program.method === "reported") {
    // The supplier's own figure, so far, and at the same pace for the year.
    const reported = dataThrough
      ? counted.reduce((n, l) => n + (l.reportedRebate ? (l.reportedRebate * amountWithin(l, from, through)) / (l.amount || 1) : 0), 0)
      : 0;
    now = { rate: ytd ? reported / ytd : 0, rebate: reported };
    proj = { rate: now.rate, rebate: reported * pace };
  }

  // Next tier: only meaningful for dollar tiers.
  let nextTier: Standing["nextTier"] = null;
  if (program.method === "tiers_all" || program.method === "tiers_marginal") {
    const basisAmount = tierProjected ?? projected;
    const next = [...program.tiers].sort((a, b) => a.threshold - b.threshold).find((t) => t.threshold > basisAmount);
    if (next) {
      const dollarsNeeded = next.threshold - basisAmount;
      const withNext = rebateFor(program, tierProjected != null ? projected : next.threshold, {
        tierAmount: tierProjected != null ? next.threshold : undefined,
      });
      nextTier = { threshold: next.threshold, rate: next.rate, dollarsNeeded, extraRebate: Math.max(0, withNext.rebate - proj.rebate) };
    }
  }

  return {
    ytd,
    priorSamePeriod,
    priorFull,
    projected,
    rateNow: qualifiesNow ? now.rate : 0,
    rebateNow: qualifiesNow ? now.rebate : 0,
    rateProjected: qualifies ? proj.rate : 0,
    rebateProjected: qualifies ? proj.rebate : 0,
    qualifies,
    nextTier,
  };
}

/**
 * Where a program stands. `groupLines` are group totals (companyId null);
 * `memberLines` are per-company lines (all members for admins, one for a member).
 */
export function computeProgram(program: RebateProgram, groupLines: PurchaseLine[], memberLines: PurchaseLine[]): ProgramResult {
  const { periodStart: from, periodEnd: to } = program;
  const relevant = (l: PurchaseLine) =>
    lineCounts(program.productLines, l.productLine) || (program.tierLines != null && lineCounts(program.tierLines, l.productLine));
  const inPeriod = groupLines.filter((l) => relevant(l) && amountWithin(l, from, to) !== 0);
  const lastEnd = inPeriod.reduce<number | null>((m, l) => Math.max(m ?? 0, Math.min(toTime(l.periodEnd), toTime(to))), null);
  const dataThrough = lastEnd != null ? toDay(lastEnd) : null;
  const elapsed = dataThrough ? Math.min(1, days(from, dataThrough) / days(from, to)) : 0;

  const group = standing(program, groupLines, dataThrough, elapsed);

  const byCompany = new Map<string, PurchaseLine[]>();
  for (const l of memberLines) if (l.companyId) byCompany.set(l.companyId, [...(byCompany.get(l.companyId) ?? []), l]);

  const members = new Map<string, Standing & { share: number }>();
  for (const [companyId, lines] of byCompany) {
    if (program.basis === "member" || program.method === "reported") {
      // Each member's own tiers and growth (e.g. Kuriyama hydraulics, Thermoid growth bonus).
      const own = standing({ ...program, baselineAmount: null }, lines, dataThrough, elapsed);
      members.set(companyId, { ...own, share: group.ytd ? own.ytd / group.ytd : 0 });
    } else {
      // Group programs: the group's rate, shared in proportion to purchases.
      const own = standing({ ...program, method: "flat", tiers: [{ threshold: 0, rate: 1 }] }, lines, dataThrough, elapsed);
      const share = group.ytd > 0 ? own.ytd / group.ytd : 0;
      const shareProjected = group.projected > 0 ? own.projected / group.projected : 0;
      members.set(companyId, {
        ytd: own.ytd,
        priorSamePeriod: own.priorSamePeriod,
        priorFull: own.priorFull,
        projected: own.projected,
        rateNow: group.ytd ? group.rebateNow / group.ytd : 0,
        rebateNow: group.rebateNow * share,
        rateProjected: group.projected ? group.rebateProjected / group.projected : 0,
        rebateProjected: group.rebateProjected * shareProjected,
        qualifies: group.qualifies,
        nextTier: group.nextTier
          ? { ...group.nextTier, extraRebate: group.nextTier.extraRebate * shareProjected }
          : null,
        share,
      });
    }
  }
  // For member programs, the group figures are the members' sums.
  if (program.basis === "member" && program.method !== "reported" && members.size) {
    const all = [...members.values()];
    group.rebateNow = all.reduce((n, m) => n + m.rebateNow, 0);
    group.rebateProjected = all.reduce((n, m) => n + m.rebateProjected, 0);
    group.rateNow = group.ytd ? group.rebateNow / group.ytd : 0;
    group.rateProjected = group.projected ? group.rebateProjected / group.projected : 0;
    group.nextTier = null;
  }
  return { program, elapsed, dataThrough, group, members };
}
