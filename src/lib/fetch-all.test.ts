import { expect, it } from "vitest";
import { fetchAll } from "./fetch-all";

it("keeps asking until a short page", async () => {
  const all = Array.from({ length: 2213 }, (_, i) => i);
  const calls: [number, number][] = [];
  const rows = await fetchAll(async (from, to) => {
    calls.push([from, to]);
    return { data: all.slice(from, to + 1), error: null };
  });
  expect(rows).toEqual(all);
  expect(calls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
});
