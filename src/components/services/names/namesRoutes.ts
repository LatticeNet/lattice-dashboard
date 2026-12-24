/**
 * Whether there are names to show, and the address of one of them.
 *
 * A server from before design 35 S4 part 3 does not know /api/names, and one
 * that does refuses it to an account that may not read names on every machine.
 * The first such answer is remembered, for the server until it shows another
 * build (useCapabilityRefresh) and for the account until another one signs in,
 * so the tab and the palette together ask once and are then without names.
 *
 * Free of components, so `node --test` covers it directly.
 */
import { shallowRef } from "vue";

import { api, type NamesImport, type NamesReport } from "@/lib/api";
import { ApiError, type RequestOptions } from "@/lib/api/client";

import { SERVICES_PATH, isRouteMissing } from "../serviceRoutes";

/** The layer of the services page that lists the names (`?view=names`). */
export const NAMES_LAYER = "names";
/** Query keys of the list, under its own prefix. */
export const NAMES_PARAMS = { q: "names.q", end: "names.end", row: "names.row", page: "names.page" } as const;

const serverHasNone = shallowRef(false);
const refusedTo = shallowRef<string>();

export const namesAbsent = (actor: string | undefined): boolean => serverHasNone.value || (!!actor && refusedTo.value === actor);
export function forgetNoNames(): void {
  serverHasNone.value = false;
  refusedTo.value = undefined;
}

interface Account {
  principal?: { actor_id: string; server_allowlist?: string[] | null } | null;
  can: (scope: string) => boolean;
}
/** Whether to ask at all. The server refuses an account without the scope or with only some machines, so that request is not made. */
export function mayReadNames(account: Account): boolean {
  const machines = account.principal?.server_allowlist ?? [];
  return account.can("inventory:read") && (!machines.length || machines.includes("*")) && !namesAbsent(account.principal?.actor_id);
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const hasTexts = (value: Json, keys: readonly string[]): boolean => keys.every((key) => typeof value[key] === "string");
const listsOnly = (value: Json, keys: readonly string[]): boolean => keys.every((key) => value[key] === undefined || Array.isArray(value[key]));

const isPart = (part: unknown): boolean => isObject(part) && hasTexts(part, ["part", "status"]) && listsOnly(part, ["zones"]);
const isRow = (row: unknown): boolean =>
  isObject(row) &&
  hasTexts(row, ["name", "type", "zone", "content", "end"]) &&
  listsOnly(row, ["doubt"]) &&
  isObject(row.access) &&
  hasTexts(row.access, ["state"]) &&
  listsOnly(row.access, ["decisions", "paths"]) &&
  Array.isArray(row.path) &&
  row.path.every((hop) => isObject(hop) && hasTexts(hop, ["kind"]));

export const isImport = (value: unknown): value is NamesImport => isObject(value) && hasTexts(value, ["status"]) && (value.parts === undefined || (Array.isArray(value.parts) && value.parts.every(isPart)));

/** Whether an answer has what the tab, the list and the palette read without asking. A proxy or a server at fault can answer 200 with anything. */
export function isNamesReport(value: unknown): value is NamesReport {
  return isObject(value) && isImport(value.import) && Array.isArray(value.names) && value.names.every(isRow);
}
/** The code of the error for an answer that is no list of names. */
export const UNREADABLE = "names_unreadable";

/** The one read of the names, for the tab and for the palette. */
export async function readNames(actor: string | undefined, options?: RequestOptions): Promise<NamesReport> {
  try {
    // yagni: the whole list in one answer, also for the count on the tab. Fine for the
    // sixty names there are; at the limit of 10,000 it is about 7 MB for each opening of
    // the services page. Then read it on the Names layer only, and leave the count out.
    const report: unknown = await api.names.list(options);
    if (!isNamesReport(report)) throw new ApiError(200, UNREADABLE, "The answer of the server is not a list of names.");
    return report;
  } catch (error) {
    if (isRouteMissing(error)) serverHasNone.value = true;
    else if (error instanceof ApiError && error.isForbidden) refusedTo.value = actor;
    throw error;
  }
}

export interface NamesTarget {
  path: string;
  query: Record<string, string>;
}
/** The row of a name in the list, opened. */
export const nameRowTarget = (name: string): NamesTarget => ({ path: SERVICES_PATH, query: { view: NAMES_LAYER, [NAMES_PARAMS.row]: name } });
/** The list with a search. */
export const nameListTarget = (text: string): NamesTarget => ({ path: SERVICES_PATH, query: { view: NAMES_LAYER, [NAMES_PARAMS.q]: text } });
