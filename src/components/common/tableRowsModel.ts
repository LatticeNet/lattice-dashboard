/**
 * Pure model for the order of a table's rows and the selection over them.
 *
 * A selection outlives a filter: rows that a filter hides stay selected, so a
 * page can gather rows over several searches. What acts on "the first 500" has
 * to follow the order on screen, and a count has to say which of the selected
 * rows are on it.
 *
 * Kept free of Vue so `node --test` covers it directly.
 */

/**
 * Null, undefined and "" sort last in either direction, so only the comparison
 * of two values is turned round. Multiplying the whole result by the direction
 * put every empty row first in a descending sort, which is the newest-first
 * order a time column is read in.
 */
export function compareValues(a: unknown, b: unknown, dir: 1 | -1): number {
  const aNil = a == null || a === "";
  const bNil = b == null || b === "";
  if (aNil && bNil) return 0;
  if (aNil) return 1;
  if (bNil) return -1;
  if (typeof a === "number" && typeof b === "number") return (a - b) * dir;
  const an = typeof a === "number" ? a : Number(a);
  const bn = typeof b === "number" ? b : Number(b);
  if (!Number.isNaN(an) && !Number.isNaN(bn)) return (an - bn) * dir;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" }) * dir;
}

export function orderRows<T>(rows: readonly T[], valueOf: (row: T) => unknown, dir: "asc" | "desc"): T[] {
  return [...rows].sort((a, b) => compareValues(valueOf(a), valueOf(b), dir === "asc" ? 1 : -1));
}

/** What the header checkbox shows for the rows it stands for. */
export function selectionState(ids: readonly string[], selected: ReadonlySet<string>): boolean | "indeterminate" {
  let count = 0;
  for (const id of ids) if (selected.has(id)) count += 1;
  if (count === 0) return false;
  return count === ids.length ? true : "indeterminate";
}

/** The selection after the header checkbox: it adds or removes the rows it stands for and leaves hidden ones alone. */
export function selectAll(ids: readonly string[], selected: ReadonlySet<string>, on: boolean): Set<string> {
  const next = new Set(selected);
  for (const id of ids) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}

/** How many selected rows are on screen, and how many a filter hides. */
export function selectionCounts(shownIds: readonly string[], selected: ReadonlySet<string>): { shown: number; hidden: number } {
  let shown = 0;
  for (const id of shownIds) if (selected.has(id)) shown += 1;
  return { shown, hidden: selected.size - shown };
}

/** The selected ids in the order on screen; the ones a filter hides follow, in the page's own order. */
export function selectedInOrder(selected: ReadonlySet<string>, shownIds: readonly string[], pageIds: readonly string[]): string[] {
  return [...new Set([...shownIds, ...pageIds])].filter((id) => selected.has(id));
}
