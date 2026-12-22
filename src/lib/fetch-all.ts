/**
 * Every row of a query, fetched 1,000 at a time. The database returns at most
 * 1,000 rows per request, so a large report's purchases need several.
 * `page(from, to)` must build the same ordered query each time with .range(from, to).
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  max = 200_000,
): Promise<T[]> {
  const size = 1000;
  const rows: T[] = [];
  for (let from = 0; from < max; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < size) break;
  }
  return rows;
}
