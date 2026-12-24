/**
 * What the list, the palette and the open row say of an end that is no place.
 * Bare, "Leads nowhere" is about the whole name, so it is only for one without
 * another end: somebody could take away a record that works.
 */
import type { useI18n } from "vue-i18n";

import { formatCount } from "@/lib/format";

import type { Destination } from "./namesModel";

type Translate = ReturnType<typeof useI18n>["t"];

const LISTED = 2;
export function listed(t: Translate, items: readonly string[]): string {
  const more = items.length - LISTED;
  const list = items.slice(0, LISTED).join(t("names.import.join"));
  return more > 0 ? t("names.import.listMore", { list, n: formatCount(more) }) : list;
}

/** "Leads nowhere", or which requests or which record do. */
export function endText(t: Translate, place: Pick<Destination, "end" | "scope">): string {
  const end = place.end === "nowhere" ? "nowhere" : "not_known";
  if (!place.scope) return t(`names.end.${end}`);
  const { kind, what, n } = place.scope;
  return t(`names.partly.${end}.${kind}`, { what: listed(t, what) }, n);
}
