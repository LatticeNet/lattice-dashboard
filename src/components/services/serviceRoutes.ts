/**
 * The address of a service's own page, and whether the server can fill it.
 *
 *   service:node_a1/systemd/nginx.service   /services/node_a1/systemd/nginx.service
 *   service:node_a1/compose/shop/web        /services/node_a1/compose/shop/web
 *
 * A server from before design 35 S4 has neither of the two reads behind the
 * page and the palette. It answers them the way it answers any address it does
 * not know: 404 without the error body of the API. The first such answer is
 * remembered until the server shows another build (useCapabilityRefresh) or the
 * console is loaded again, so nothing asks twice, and every service then leads
 * to its row in the list, as before.
 *
 * Free of components, so `node --test` covers it directly.
 */
import { computed, shallowRef } from "vue";
import type { RouteParams } from "vue-router";

import { ApiError } from "@/lib/api/client";

/** Where the list of all services is. Its rows are named with `?services.row=`. */
export const SERVICES_PATH = "/services";

const missing = shallowRef(false);
/** False once the server answered that it has no page for a service. Reactive, so links follow it. */
export const servicePagesHere = computed(() => !missing.value);
export function noteNoServicePages(): void {
  missing.value = true;
}
/** Another server build may have them: the next read asks again. */
export function forgetServicePages(): void {
  missing.value = false;
}

/** The server does not know the address at all. A 404 about a service carries the API's error code, and the client falls back to the status without one. */
export function isRouteMissing(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404 && error.code === "404";
}

const KIND = "service:";

/** One part of an address, with the characters that unit names have and a path may hold left readable. */
function segment(text: string): string {
  return encodeURIComponent(text).replace(/%40/g, "@").replace(/%3A/gi, ":");
}

/** The page of a service by its id, or undefined for an id that is not one, such as a certificate's. */
export function servicePath(id: string): string | undefined {
  if (!id.startsWith(KIND)) return undefined;
  const parts = id.slice(KIND.length).split("/");
  return parts.length >= 3 && parts.every(Boolean) ? `${SERVICES_PATH}/${parts.map(segment).join("/")}` : undefined;
}

/** The id a page's address names. */
export function serviceIdOf(params: RouteParams): string {
  const { node = "", supervisor = "", name = "" } = params;
  return `${KIND}${[node, supervisor, name].flat().join("/")}`;
}
