/**
 * What a machine says about itself: how much it reports, whether it takes
 * orders, and what of that nobody has accepted yet. The machine sets this;
 * the console shows it and cannot change it.
 *
 * Withheld is a state of its own beside fresh, stale and unknown: the machine
 * said that it will not report the item. It is no finding and no all-clear, so
 * it is drawn neutral and counted as neither.
 *
 * A server or an agent from before this sends none of the fields, and every
 * function here then answers as if there were nothing to say.
 *
 * Pure: no Vue, no i18n. Words are under orders.level and orders.withheld.
 */
import type { Node } from "@/lib/api/types";

export type LevelFields = Partial<Pick<Node, "agent_level" | "agent_withheld" | "agent_frozen" | "agent_withheld_unaccepted">>;

/** Orders and settings a machine may refuse. */
export const ORDER_ITEMS = ["tasks", "terminal", "ip_script", "ip_resolvers", "prefetch", "log_sources", "trace", "debug", "beacon", "fallback_servers"] as const;
/** What a machine may leave out of its reports. */
export const REPORT_ITEMS = ["services", "metrics", "addresses", "hostname", "host_facts", "guard_reality", "logins", "monitors", "inventory", "usage", "config"] as const;
export type WithheldItem = (typeof ORDER_ITEMS)[number] | (typeof REPORT_ITEMS)[number];

const KNOWN: readonly string[] = [...ORDER_ITEMS, ...REPORT_ITEMS];

export function isKnownItem(item: string): item is WithheldItem {
  return KNOWN.includes(item);
}

export function withholds(node: LevelFields | null | undefined, item: WithheldItem): boolean {
  return !!node?.agent_withheld?.includes(item);
}

/** The label of a machine that is not open: private and observe are choices, "less" is a level this console does not know. */
export type LevelMark = "private" | "observe" | "less";

export function levelMark(node: LevelFields | null | undefined): LevelMark | null {
  if (node?.agent_level === "private" || node?.agent_level === "observe") return node.agent_level;
  return node?.agent_withheld?.length ? "less" : null;
}

/** Why the machine itself refuses an order: it was frozen by hand, or its level takes none. */
export function refusal(node: LevelFields | null | undefined, item: WithheldItem): "frozen" | "level" | null {
  if (node?.agent_frozen) return "frozen";
  return withholds(node, item) ? "level" : null;
}

/**
 * What a node's state means for a machine of this level, as a key under
 * orders.level.status, or null when the usual sentence is true. A private one
 * reports every five minutes and nothing else, so "within 90 seconds" and "no
 * fault found" are both untrue of it; one that withholds something was not
 * judged on that.
 */
export function levelStatus(node: LevelFields | null | undefined, status: string): "privateOnline" | "privateOffline" | "lessOnline" | null {
  if (node?.agent_level === "private") return status === "online" ? "privateOnline" : status === "offline" ? "privateOffline" : null;
  const leavesOut = node?.agent_withheld?.some((item) => !(ORDER_ITEMS as readonly string[]).includes(item));
  return leavesOut && status === "online" ? "lessOnline" : null;
}

/** Items in the order a person asks about them: orders first, then reports, then any this console has no words for. */
export function orderedItems(items: readonly string[]): string[] {
  const rank = (item: string) => (isKnownItem(item) ? KNOWN.indexOf(item) : KNOWN.length);
  return [...items].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** What the machine withholds and nobody has accepted, or null. */
export function unaccepted(node: LevelFields | null | undefined): string[] | null {
  return node?.agent_withheld_unaccepted?.length ? orderedItems(node.agent_withheld_unaccepted) : null;
}

/**
 * The list an acceptance names: everything the page showed as withheld, not
 * only the new part, because the server compares it with all the machine
 * withholds by then.
 */
export function acceptanceList(node: LevelFields): string[] {
  return [...new Set([...(node.agent_withheld ?? []), ...(node.agent_withheld_unaccepted ?? [])])].sort();
}
