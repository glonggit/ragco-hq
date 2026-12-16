import { describe, expect, it } from "vitest";
import { amountWithin, computeProgram, rebateFor, type PurchaseLine, type RebateProgram } from "./rebates";

const program = (p: Partial<RebateProgram>): RebateProgram => ({
  id: "p",
  supplierId: "s",
  name: "Test",
  periodStart: "2026-01-01",
  periodEnd: "2026-12-31",
  method: "tiers_all",
  basis: "group",
  productLines: null,
  tierLines: null,
  minShareOfPrior: null,
  baselineAmount: null,
  paidTo: "ragco",
  tiers: [],
  ...p,
});
const line = (companyId: string | null, amount: number, periodStart = "2026-01-01", periodEnd = "2026-12-31", productLine: string | null = null): PurchaseLine => ({
  companyId,
  amount,
  periodStart,
  periodEnd,
  productLine,
});

describe("rebateFor: the agreements' own examples", () => {
  const flexaust = program({
    tiers: [
      { threshold: 900_000, rate: 0.01 },
      { threshold: 1_035_000, rate: 0.02 },
      { threshold: 1_200_000, rate: 0.03 },
      { threshold: 1_350_000, rate: 0.04 },
      { threshold: 1_500_000, rate: 0.05 },
    ],
  });
  it("Flexaust: $1,150,000 earns 2% = $23,000; $975,000 earns 1% = $9,750", () => {
    expect(rebateFor(flexaust, 1_150_000).rebate).toBeCloseTo(23_000);
    expect(rebateFor(flexaust, 975_000).rebate).toBeCloseTo(9_750);
    expect(rebateFor(flexaust, 899_999).rebate).toBe(0);
  });
  it("Thermoid: $1,975,000 earns 1.5% = $29,625", () => {
    const thermoid = program({ tiers: [{ threshold: 1_900_000, rate: 0.01 }, { threshold: 1_950_000, rate: 0.015 }, { threshold: 2_000_000, rate: 0.02 }] });
    expect(rebateFor(thermoid, 1_975_000).rebate).toBeCloseTo(29_625);
  });
  it("Thermoid growth bonus: $50K → $56K earns $300; $100K → $150K earns $5,000", () => {
    const bonus = program({ method: "growth_dollars", tiers: [{ threshold: 0.1, rate: 0.05 }, { threshold: 0.2, rate: 0.1 }] });
    expect(rebateFor(bonus, 56_000, { baseline: 50_000 }).rebate).toBeCloseTo(300);
    expect(rebateFor(bonus, 150_000, { baseline: 100_000 }).rebate).toBeCloseTo(5_000);
    expect(rebateFor(bonus, 54_000, { baseline: 50_000 }).rebate).toBe(0);
  });
  it("Beltservice: 1% to $5,797,000, then 2% on the dollars above", () => {
    const belt = program({ method: "tiers_marginal", tiers: [{ threshold: 0, rate: 0.01 }, { threshold: 5_797_000, rate: 0.02 }] });
    expect(rebateFor(belt, 5_161_600).rebate).toBeCloseTo(51_616); // their Nov 19 update
    expect(rebateFor(belt, 6_000_000).rebate).toBeCloseTo(57_970 + 4_060);
  });
  it("Gasket Resources: not retroactive", () => {
    const gri = program({ method: "tiers_marginal", tiers: [{ threshold: 2_100_000, rate: 0.02 }, { threshold: 2_400_000, rate: 0.03 }, { threshold: 2_700_000, rate: 0.05 }] });
    expect(rebateFor(gri, 2_500_000).rebate).toBeCloseTo(6_000 + 3_000);
    expect(rebateFor(gri, 2_000_000).rebate).toBe(0);
  });
  it("Kuriyama: 1% from dollar one, more with group growth", () => {
    const kuri = program({ method: "growth_rate_all", tiers: [{ threshold: -1, rate: 0.01 }, { threshold: 0.075, rate: 0.02 }, { threshold: 0.15, rate: 0.03 }] });
    expect(rebateFor(kuri, 900_000, { baseline: 808_552 }).rate).toBe(0.02);
    expect(rebateFor(kuri, 700_000, { baseline: 808_552 }).rate).toBe(0.01);
    expect(rebateFor(kuri, 700_000, { baseline: null }).rate).toBe(0.01);
  });
  it("APG: tier set by the economy basket, paid on all", () => {
    const apg = program({ tiers: [{ threshold: 0, rate: 0.02 }, { threshold: 350_000, rate: 0.03 }] });
    expect(rebateFor(apg, 600_000, { tierAmount: 300_000 }).rebate).toBeCloseTo(12_000);
    expect(rebateFor(apg, 600_000, { tierAmount: 400_000 }).rebate).toBeCloseTo(18_000);
  });
  it("Texcel growth: rate set by growth dollars, paid on the growth only", () => {
    const tx = program({ method: "growth_amount", tiers: [{ threshold: 500_000, rate: 0.015 }, { threshold: 750_000, rate: 0.03 }, { threshold: 1_000_000, rate: 0.05 }] });
    expect(rebateFor(tx, 10_374_776, { baseline: 9_574_776 }).rebate).toBeCloseTo(800_000 * 0.03);
    expect(rebateFor(tx, 9_974_776, { baseline: 9_574_776 }).rebate).toBe(0);
    expect(rebateFor(tx, 9_000_000, { baseline: 9_574_776 }).rebate).toBe(0);
  });
  it("Tompkins: flat 7%", () => expect(rebateFor(program({ method: "flat", tiers: [{ threshold: 0, rate: 0.07 }] }), 100_000).rebate).toBeCloseTo(7_000));
});

describe("amountWithin", () => {
  it("counts the overlapping share of a period, by days", () => {
    // MRC: a Mar 16 – Sep 30 total, program from Apr 1
    expect(amountWithin(line(null, 199, "2026-03-16", "2026-09-30"), "2026-04-01", "2026-12-31")).toBeCloseTo(183);
    expect(amountWithin(line(null, 100, "2025-01-01", "2025-12-31"), "2026-01-01", "2026-12-31")).toBe(0);
  });
});

describe("computeProgram", () => {
  const dixon = program({ tiers: [{ threshold: 2_435_000, rate: 0.01 }, { threshold: 2_750_000, rate: 0.015 }] });
  const groupJanSep = [line(null, 2_321_572, "2026-01-01", "2026-09-30")];
  const members = [line("bluewater", 400_000, "2026-01-01", "2026-09-30"), line("acadiana", 100_000, "2026-01-01", "2026-09-30")];

  it("projects the full year at the current pace", () => {
    const r = computeProgram(dixon, groupJanSep, members);
    expect(r.dataThrough).toBe("2026-09-30");
    expect(r.elapsed).toBeCloseTo(273 / 365);
    expect(r.group.projected).toBeCloseTo((2_321_572 * 365) / 273);
    expect(r.group.rateNow).toBe(0); // under $2,435,000 so far
    expect(r.group.rateProjected).toBe(0.015); // ~$3.10M by Dec 31
  });

  it("shares a group rebate in proportion to purchases", () => {
    const r = computeProgram(dixon, groupJanSep, members);
    const bw = r.members.get("bluewater")!;
    expect(bw.share).toBeCloseTo(400_000 / 2_321_572);
    expect(bw.rebateProjected).toBeCloseTo(r.group.rebateProjected * (400_000 / 2_321_572));
    expect(bw.rateProjected).toBeCloseTo(0.015);
  });

  it("shows the next tier and what it would add", () => {
    const r = computeProgram(dixon, [line(null, 1_500_000, "2026-01-01", "2026-06-30")], []);
    // pace ~ $3.02M: already past both tiers
    expect(r.group.nextTier).toBeNull();
    const r2 = computeProgram(dixon, [line(null, 1_000_000, "2026-01-01", "2026-06-30")], []);
    // pace ~ $2.02M: next is $2,435,000 at 1%
    expect(r2.group.nextTier?.threshold).toBe(2_435_000);
    expect(r2.group.nextTier?.extraRebate).toBeCloseTo(24_350);
  });

  it("applies a minimum share of last year", () => {
    const belt = program({ method: "tiers_marginal", minShareOfPrior: 0.9, tiers: [{ threshold: 0, rate: 0.01 }, { threshold: 5_797_000, rate: 0.02 }] });
    const prior = line(null, 5_269_790, "2025-01-01", "2025-12-31");
    const ok = computeProgram(belt, [prior, line(null, 3_900_000, "2026-01-01", "2026-09-30")], []);
    expect(ok.group.qualifies).toBe(true); // pace ~ $5.21M ≥ $4.74M
    const short = computeProgram(belt, [prior, line(null, 3_000_000, "2026-01-01", "2026-09-30")], []);
    expect(short.group.qualifies).toBe(false); // pace ~ $4.01M
    expect(short.group.rebateProjected).toBe(0);
  });

  it("counts only the program's product lines (Thermoid hose, not belts)", () => {
    const hose = program({ productLines: ["Hose"], tiers: [{ threshold: 0, rate: 0.01 }] });
    const r = computeProgram(hose, [line(null, 900, "2026-01-01", "2026-12-31", "Hose"), line(null, 500, "2026-01-01", "2026-12-31", "Belts")], []);
    expect(r.group.ytd).toBe(900);
  });

  it("member programs use each member's own spend and growth", () => {
    const hyd = program({ basis: "member", tiers: [{ threshold: 25_000, rate: 0.01 }, { threshold: 100_000, rate: 0.04 }] });
    const r = computeProgram(
      hyd,
      [line(null, 130_000)],
      [line("a", 120_000), line("b", 10_000)],
    );
    expect(r.members.get("a")!.rebateProjected).toBeCloseTo(4_800);
    expect(r.members.get("b")!.rebateProjected).toBe(0);
    expect(r.group.rebateProjected).toBeCloseTo(4_800);
  });

  it("uses the rebate the supplier reports (Kuriyama), member by member", () => {
    const kuri = program({ method: "reported", periodEnd: "2026-12-31" });
    const r = computeProgram(
      kuri,
      [{ ...line(null, 1_000_000, "2026-01-01", "2026-06-30"), reportedRebate: 10_000 }],
      [{ ...line("a", 600_000, "2026-01-01", "2026-06-30"), reportedRebate: 7_000 }, { ...line("b", 400_000, "2026-01-01", "2026-06-30"), reportedRebate: 3_000 }],
    );
    expect(r.group.rebateNow).toBeCloseTo(10_000);
    expect(r.group.rebateProjected).toBeCloseTo((10_000 * 365) / 181);
    expect(r.members.get("a")!.rebateNow).toBeCloseTo(7_000);
  });

  it("with no data yet, everything is zero", () => {
    const r = computeProgram(dixon, [], []);
    expect(r.elapsed).toBe(0);
    expect(r.group.projected).toBe(0);
    expect(r.group.rebateProjected).toBe(0);
  });
});
