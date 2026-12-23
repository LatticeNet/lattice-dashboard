/**
 * Pure model for the leftovers under the service list (design 35, slice S2):
 * what GET /api/cleanup lists, grouped by kind, and whether there is anything
 * to show at all.
 *
 * A row is a hint and never a verdict. Lattice cannot prove that something is
 * not used, so nothing here says so.
 *
 * Kept free of Vue so `node --test` covers it directly.
 */
import type { CleanupItem } from "@/lib/api/sovereignTypes";
import { splitUser } from "@/views/fleet/attentionModel";

export const CLEANUP_KINDS = ["certificate", "container", "process"] as const;
export type CleanupKind = (typeof CLEANUP_KINDS)[number];

export function knownCleanupKind(kind: string): CleanupKind | undefined {
  return (CLEANUP_KINDS as readonly string[]).includes(kind) ? (kind as CleanupKind) : undefined;
}

export interface CleanupRow {
  id: string;
  nodeId: string;
  nodeName: string;
  name: string;
  uid?: string;
  since?: string;
  detail: CleanupDetail;
  /** It is a row of the service list too, so a link can lead to it. A certificate is not. */
  listed: boolean;
}

/** A message key under fleet.services.cleanup.detail, or the server's text when it does not read as expected. */
export type CleanupDetail = { key: "certificate" | "container" | "containerBare" | "process" | "processMore"; params: Record<string, string | number> } | { text: string };

export interface CleanupGroup {
  kind: string;
  rows: CleanupRow[];
}

/** Rows by kind, the console's kinds first; the server already sorted them by machine and name. */
export function cleanupGroups(items: readonly CleanupItem[]): CleanupGroup[] {
  const kinds = [...CLEANUP_KINDS, ...new Set(items.map((item) => item.kind).filter((kind) => !knownCleanupKind(kind)))];
  return kinds.map((kind) => ({ kind, rows: items.filter((item) => item.kind === kind).map(cleanupRow) })).filter((group) => group.rows.length > 0);
}

function cleanupRow(item: CleanupItem): CleanupRow {
  return {
    id: item.id,
    nodeId: item.node_id,
    nodeName: item.node_name || item.node_id,
    ...splitUser(item.id, item.name),
    since: item.since && !Number.isNaN(Date.parse(item.since)) ? item.since : undefined,
    detail: cleanupDetail(item),
    listed: item.id.startsWith("service:"),
  };
}

/** The server writes the detail in English; these are its three sentences (attention/cleanup.go). */
export function cleanupDetail(item: Pick<CleanupItem, "kind" | "detail">): CleanupDetail {
  if (item.kind === "certificate" && item.detail === "expired, no use seen") return { key: "certificate", params: {} };
  if (item.kind === "container") {
    const exited = /^(.+), exit status (-?\d+)$/.exec(item.detail);
    if (exited) {
      const code = Number(exited[2]);
      return exited[1] === "unknown image" ? { key: "containerBare", params: { code } } : { key: "container", params: { image: exited[1]!, code } };
    }
  }
  if (item.kind === "process") {
    const listens = /^listens on (.+?)(?: and (\d+) more)?$/.exec(item.detail);
    if (listens?.[2]) return { key: "processMore", params: { ports: listens[1]!, n: Number(listens[2]) } };
    if (listens) return { key: "process", params: { ports: listens[1]! } };
  }
  return { text: item.detail };
}

/**
 * `absent`: nothing to say, because nothing is left over, the first read is
 * still out, or the server has no such list (404). `failed`: the list was
 * never read, which must not pass for an empty one. `list` with `stale`: the
 * last good rows, after a later read failed.
 */
export type CleanupView = { state: "absent" } | { state: "failed" } | { state: "list"; stale: boolean };

export function cleanupView(items: readonly CleanupItem[] | undefined, error: { status?: number } | undefined): CleanupView {
  if (error?.status === 404) return { state: "absent" };
  if (!items) return { state: error ? "failed" : "absent" };
  if (items.length > 0) return { state: "list", stale: !!error };
  return { state: error ? "failed" : "absent" };
}
