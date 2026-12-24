/**
 * The switches of the service harness, read before any other fixture is. It
 * stands on fixtures that have switches of their own, and one word means
 * something else to them: `server=old` is a server from before signing there,
 * and here the one that is live before design 35 S4, which signs and has no
 * page for a service. So the word is taken out of the address while those
 * modules load, and serviceFakeApi puts it back.
 *
 * This module has to be the first import of serviceFakeApi.
 */
export const SWITCHES = new URLSearchParams(window.location.search);

function rewrite(change: (query: URLSearchParams) => void): void {
  const address = new URL(window.location.href);
  change(address.searchParams);
  history.replaceState(history.state, "", address);
}
if (SWITCHES.has("server")) rewrite((query) => query.delete("server"));
export function restoreAddress(): void {
  if (SWITCHES.has("server")) rewrite((query) => query.set("server", SWITCHES.get("server")!));
}
