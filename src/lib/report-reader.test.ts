import { describe, expect, it } from "vitest";
import { fitLayout, guessThrough, guessUse, lastQuarterEnd, money, readReport, totalsByName, type Grid } from "./report-reader";
import { alignPdfLines, parseCsv } from "./report-files";
import { makeMatcher, tokens } from "./name-match";

const ctx = { year: 2026, through: 9 };

describe("money", () => {
  it("reads report-style numbers", () => {
    expect(money("$1,234.50")).toBe(1234.5);
    expect(money("(12.00)")).toBe(-12);
    expect(money("-30.24")).toBe(-30.24);
    expect(money("$ -5")).toBe(-5);
    expect(money("Phone:")).toBeNull();
    expect(money("")).toBeNull();
  });
});

describe("guessUse", () => {
  it.each([
    ["January", "m1"],
    ["2026-Sep", "m9"],
    ["Jan-26", "m1"],
    ["JULY", "m7"],
    ["2026 Q2", "q2"],
    ["Jan - Sep 26", "ytd"],
    ["2026 YTD Sales thru September", "ytd"],
    ["2025 YTD Sales thru September", "pytd"],
    ["Sales PYTD", "pytd"],
    ["Sales PYR", "py"],
    ["2025 Sales", "py"],
    ["YTD vs PYTD", "skip"],
    ["% Diff", "skip"],
    ["Growth", "skip"],
    ["Rebate Due", "rebate"],
    ["Grand Total", "ytd"],
    ["Sep-25", "skip"],
  ])("%s → %s", (h, use) => expect(guessUse(h, ctx)).toBe(use));
});

const monthly: Grid = {
  name: "Sheet1",
  rows: [
    ["Acme Supply 2026 report"],
    ["Customer", "City", "Jan", "Feb", "Mar", "Oct", "Grand Total", "2025 Sales"],
    ["Bluewater Rubber & Gasket", "Houma", 100, 200, null, 0, 300, 1000],
    ["Acadiana Rubber", "Lafayette", 50, "", 25, 0, 75, 400],
    ["Grand Total", "", 150, 200, 25, 0, 375, 1400],
    [],
    ["Product group", "2025"],
    ["Hose", 999999],
  ],
};

describe("readReport", () => {
  it("reads months, skips totals and stops at the table's total", () => {
    const layout = fitLayout(null, [monthly], ctx);
    expect(layout.parts[0].headerRow).toBe(2);
    expect(layout.parts[0].nameCol).toBe(0);
    expect(layout.parts[0].columns["Grand Total"]).toBe("skip");
    const r = readReport([monthly], layout, ctx);
    const t = totalsByName(r.lines, ctx);
    expect([...t.keys()]).toEqual(["Bluewater Rubber & Gasket", "Acadiana Rubber"]);
    expect(t.get("Bluewater Rubber & Gasket")).toEqual({ thisYear: 300, lastYear: 1000, rebate: 0 });
    expect(r.lines.find((l) => l.sourceName === "Acadiana Rubber" && l.periodStart === "2026-03-01")?.periodEnd).toBe("2026-03-31");
    expect(r.lines.find((l) => l.periodStart === "2025-01-01")?.periodEnd).toBe("2025-12-31");
  });

  it("stops at the table's total and ignores figures below it (American Biltrite)", () => {
    const g: Grid = {
      name: "2026",
      rows: [
        ["AMERICAN BILTRITE"],
        [],
        ["RAGCO LOCATION", "MANAGER", "CITY", "ST", "January", "February"],
        ["ACADIANA RUBBER", "Lee", "Lafayette", "LA", 0, 100],
        ["BIG RIVER RUBBER", "Mert", "Owensboro", "KY", 50, 25],
        ["CAPITAL RUBBER", "Brian", "Tallahassee", "FL", 5, 5],
        ["TOTAL PURCHASES", "", "", "", 55, 130],
        [],
        ["IMPORT SALES", "", "", "", 40, 20],
      ],
    };
    const t = totalsByName(readReport([g], fitLayout(null, [g], ctx), ctx).lines, ctx);
    expect([...t.keys()]).toEqual(["ACADIANA RUBBER", "BIG RIVER RUBBER", "CAPITAL RUBBER"]);
    expect([...t.values()].reduce((s, v) => s + v.thisYear, 0)).toBe(185);
  });

  it("leaves out months after the report's last month", () => {
    const layout = fitLayout(null, [monthly], ctx);
    const r = readReport([monthly], layout, { year: 2026, through: 1 });
    expect(totalsByName(r.lines, ctx).get("Bluewater Rubber & Gasket")?.thisYear).toBe(100);
  });

  it("finds the last month with figures", () => {
    expect(guessThrough([monthly], fitLayout(null, [monthly], ctx), 2026)).toBe(3);
  });

  it("reads customer-total rows named by the heading above (Klinger style)", () => {
    const g: Grid = {
      name: "R",
      rows: [
        ["Item No.", "Item Description", "Quantity", "Amount"],
        ["ACAD1614", "ACADIANA RUBBER", "Phone:", "Contact:"],
        ["KS-1", "Green sheet", 10, 391.7],
        ["KS-2", "Red sheet", 2, 100],
        ["ACAD1614", "Customer Total", "", 491.7],
        ["ALBA0541", "ALBANY RUBBER", "Phone:", "Contact:"],
        ["KS-1", "Green sheet", 1, 50],
        ["ALBA0541", "Customer Total", "", 50],
        ["CAPI0001", "CAPITAL RUBBER", "Phone:", ""],
        ["CAPI0001", "Customer Total", "", 10],
      ],
    };
    const layout = fitLayout(null, [g], { year: 2026, through: 9 });
    expect(layout.parts[0].nameFromHeading).toBe(true);
    const t = totalsByName(readReport([g], layout, ctx).lines, ctx);
    expect(Object.fromEntries([...t].map(([k, v]) => [k, v.thisYear]))).toEqual({ "ACADIANA RUBBER": 491.7, "ALBANY RUBBER": 50, "CAPITAL RUBBER": 10 });
  });

  it("counts each customer's subtotal row only (Garlock style)", () => {
    const g: Grid = {
      name: "Export",
      rows: [
        ["District", "Customer Name", "Product Line", "Product Style", "Amount"],
        ["AUTH", "Total", null, null, 1000],
        ["AUTH", "ACADIANA", "Total", null, 600],
        ["AUTH", "ACADIANA", "FAB", "Total", 600],
        ["AUTH", "ACADIANA", "FAB", "XP", 600],
        ["AUTH", "ALLIED", "Total", null, 300],
        ["AUTH", "ALLIED", "SHT", "Total", 300],
        ["AUTH", "BIG RIVER", "Total", null, 100],
      ],
    };
    const t = totalsByName(readReport([g], fitLayout(null, [g], ctx), ctx).lines, ctx);
    expect([...t.values()].reduce((s, v) => s + v.thisYear, 0)).toBe(1000);
  });

  it("splits customers by product line rows beneath them (Texcel style)", () => {
    const g: Grid = {
      name: "Texcel YTD",
      rows: [
        [" ", "January", "February"],
        ["Acadiana Rubber", 30, 10],
        ["FLAT", 10, 4],
        ["IND", 20, 6],
        ["Albany Rubber", 5, null],
        ["FLAT", 5, null],
      ],
    };
    const g2: Grid = { ...g, rows: [...g.rows, ["Big River", 7, 1], ["FLAT", 7, 1], ["Capital", 2, 0], ["IND", 2, 0]] };
    const layout = fitLayout(null, [g2], ctx);
    expect(layout.parts[0].subRows?.sort()).toEqual(["FLAT", "IND"]);
    const r = readReport([g2], layout, ctx);
    expect(totalsByName(r.lines, ctx).get("Acadiana Rubber")?.thisYear).toBe(40);
    expect(new Set(r.lines.map((l) => l.productLine))).toEqual(new Set(["FLAT", "IND"]));
  });

  it("starts from the chosen supplier's sheet in a shared file", () => {
    const a: Grid = { name: "Texcel YTD", rows: monthly.rows };
    const b: Grid = { name: "SHF YTD", rows: monthly.rows };
    expect(fitLayout(null, [a, b], ctx, "SHF").parts[0].sheet).toBe("SHF YTD");
    expect(fitLayout(null, [a, b], ctx, "Texcel").parts[0].sheet).toBe("Texcel YTD");
  });

  it("keeps a saved layout's choices and guesses new columns", () => {
    const layout = fitLayout(null, [monthly], ctx);
    layout.parts[0].columns["Feb"] = "skip";
    const next: Grid = { ...monthly, rows: monthly.rows.map((r, i) => (i === 1 ? [...r.slice(0, 5), "Apr", ...r.slice(5)] : r)) };
    const fitted = fitLayout(layout, [next], ctx);
    expect(fitted.parts[0].columns["Feb"]).toBe("skip");
    expect(fitted.parts[0].columns["Apr"]).toBe("m4");
  });
});

describe("files", () => {
  it("parses CSV with quotes", () => {
    expect(parseCsv('a,"b, c","d ""q"""\n1,2,3\n')).toEqual([["a", "b, c", 'd "q"'], ["1", "2", "3"]]);
  });
  it("aligns PDF numbers from the right", () => {
    const rows = alignPdfLines([
      ["Agent", "Cust#", "Name", "Jan", "Feb", "Total"],
      ["H&A1", "201230", "ACADIANA RUBBER", "0", "1,440", "1,440"],
      ["FSC2", "ALBANY RUBBER", "620", "0", "620"],
    ]);
    expect(rows[0]).toEqual(["Agent Cust# Name", "Jan", "Feb", "Total"]);
    expect(rows[1]).toEqual(["H&A1 201230 ACADIANA RUBBER", "0", "1,440", "1,440"]);
    expect(rows[2]).toEqual(["FSC2 ALBANY RUBBER", "620", "0", "620"]);
  });
});

describe("name matching", () => {
  const suggest = makeMatcher([
    { companyId: "blue", name: "Bluewater Rubber & Gasket", aliases: ["Bluewater Rubber & Gasket - Houma"] },
    { companyId: "quality", name: "Quality Hydraulics" },
    { companyId: "js", name: "J&S Hydraulics" },
    { companyId: "irg", name: "Industrial Rubber & Gasket" },
    { companyId: "irs", name: "Industrial Rubber & Supply" },
    { companyId: "irp", name: "Industrial Rubber Products" },
    { companyId: "cap", name: "Capital Rubber & Industrial Supply" },
    { companyId: "capind", name: "Capital Industrial Products" },
    { companyId: "acad", name: "Acadiana Rubber & Gasket" },
  ]);
  it.each([
    ["1570-BLUEWATER RUBBER & GASKET", "blue"],
    ["CUS000954 | Bluewater Rubber & Gasket, Houma, Louisiana", "blue"],
    ["Quality Hydraulics, LLC", "quality"],
    ["INDUSTRIAL RUBBER & GSKT", "irg"],
    ["INDUSTRIAL RUBBER AND SUPPLY", "irs"],
    ["CAPITAL RUBBER & IND. SUPPLY CO (RAGCO)", "cap"],
    ["103-ACADIANA RUBBER", "acad"],
  ])("%s → %s", (name, id) => expect(suggest(name)?.companyId).toBe(id));
  it("doesn't guess for other companies", () => {
    expect(suggest("TRINITY RUBBER AND MACHINE PRODUCTS")).toBeNull();
    expect(suggest("Singer Group")).toBeNull();
  });
  it("drops account numbers and filler words", () => {
    expect(tokens("UB0035 BLUEWATER RUBBER & GASKET CO., INC.")).toEqual(["bluewater", "rubber", "gasket"]);
  });
});

describe("lastQuarterEnd", () => {
  it("is the last finished quarter", () => {
    expect(lastQuarterEnd(new Date(2026, 11, 21))).toEqual({ year: 2026, through: 9 });
    expect(lastQuarterEnd(new Date(2027, 1, 2))).toEqual({ year: 2026, through: 12 });
  });
});
