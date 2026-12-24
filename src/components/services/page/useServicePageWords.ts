/** The sentences of a service's page (servicePageModel has the facts): sources with their age, reasons, and where a step or a relation leads. */
import type { Ref } from "vue";
import { useI18n } from "vue-i18n";
import type { RouteLocationRaw } from "vue-router";

import { formatAge } from "@/lib/format";

import { ARRIVAL_REASONS, RECORD_REASONS, SOURCES, isKnown, reasonGroup, type Source } from "../servicePageModel";
import { SERVICES_PATH, servicePagesHere, servicePath } from "../serviceRoutes";
import { serviceListParams } from "../serviceRosterModel";
import { useSigningWords } from "../useSigningWords";

export function useServicePageWords(now: Readonly<Ref<number>>) {
  const { t, locale } = useI18n();
  const signing = useSigningWords();

  const age = (at: string | undefined): string => (Number.isNaN(Date.parse(at ?? "")) ? "" : formatAge(now.value - Date.parse(at!), locale.value));

  /** A reason as the second half of a sentence; undefined for a code that has none and is printed as it is. `ofRecord`: about a record and its address (RECORD_REASONS). `arrival`: why a name is not known to reach the machine (ARRIVAL_REASONS). */
  function reason(code: string | undefined, ofRecord = false, arrival = false): string | undefined {
    if (arrival && isKnown(ARRIVAL_REASONS, code)) return t(`servicePage.arrivalReason.${code}`);
    if (ofRecord && isKnown(RECORD_REASONS, code)) return t(`servicePage.recordReason.${code}`);
    const group = code ? reasonGroup(code) : undefined;
    if (!group) return undefined;
    return group === "page" ? t(`servicePage.reason.${code}`) : signing.because(code!);
  }

  /** Which machine had an address, and until when Lattice saw it there. One that was removed from Lattice may still run, so nothing is said to be over. */
  function was(before: { label: string; until?: string } | undefined, end: string | undefined): string {
    if (!before) return "";
    const date = signing.day(before.until);
    const key = end === "outside" ? "wasRemoved" : "was";
    return date ? t(`servicePage.reached.${key}`, { machine: before.label, date }) : t(`servicePage.reached.${key}Bare`, { machine: before.label });
  }

  /** Where a relation comes from, in the four words there are; undefined for another one. */
  const sourceWord = (source: Source): string | undefined => (isKnown(SOURCES, source.how) ? t(`servicePage.source.${source.how}`) : undefined);

  /** The page of a machine. */
  const machineTarget = (nodeId: string): RouteLocationRaw => `/nodes/${encodeURIComponent(nodeId)}`;
  /** The page of another service, or its row in the list on a server without pages. */
  const serviceTarget = (id: string): RouteLocationRaw => (servicePagesHere.value && servicePath(id)) || listTarget(id);
  /** A service's row in the list of all of them. */
  const listTarget = (id: string): RouteLocationRaw => ({ path: SERVICES_PATH, query: { [serviceListParams("services").row]: id } });

  return { age, listTarget, machineTarget, reason, serviceTarget, sourceWord, was };
}
