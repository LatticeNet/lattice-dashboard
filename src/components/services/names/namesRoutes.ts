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

import { api, type NamesReport } from "@/lib/api";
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

/** The one read of the names, for the tab and for the palette. */
export async function readNames(actor: string | undefined, options?: RequestOptions): Promise<NamesReport> {
  try {
    return await api.names.list(options);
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
