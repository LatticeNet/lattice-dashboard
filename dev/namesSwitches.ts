/**
 * The switches of the names harness, read before any other fixture is. The
 * service harness under it takes `server=old` for a server without pages of
 * services; here it is the one that is live before names, which has them. So
 * the word is out of the address while those modules load, and namesFakeApi
 * puts it back.
 *
 * This module has to be the first import of namesFakeApi.
 */
export const NAMES_SWITCHES = new URLSearchParams(window.location.search);

function rewrite(change: (query: URLSearchParams) => void): void {
  const address = new URL(window.location.href);
  change(address.searchParams);
  history.replaceState(history.state, "", address);
}
if (NAMES_SWITCHES.has("server")) rewrite((query) => query.delete("server"));
export function restoreNamesAddress(): void {
  if (NAMES_SWITCHES.has("server")) rewrite((query) => query.set("server", NAMES_SWITCHES.get("server")!));
}
