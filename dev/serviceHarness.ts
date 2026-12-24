/**
 * Opens the console at the page the switches name (dev/serviceFakeApi.ts lists
 * them), at its real address: /dev/service.html?state=refused goes to
 * /services/node_001/systemd/bark-server.service?state=refused, which reloads
 * as it is.
 */
import { SWITCHES } from "./serviceSwitches";
import { SERVICE } from "./serviceFixture";
import { servicePath } from "@/components/services/serviceRoutes";

const NODE = SERVICE.slice("service:".length).split("/")[0]!;
const PAGES: Record<string, [path: string, query?: Record<string, string>]> = {
  list: ["/services"],
  home: ["/"],
  node: [`/nodes/${NODE}`, { view: "services" }],
  map: ["/map"],
  incidents: ["/monitoring", { view: "incidents" }],
};

const [path, query = {}] = PAGES[SWITCHES.get("page") ?? ""] ?? [servicePath(SERVICE)!];
const { server: _server, ...switches } = Object.fromEntries(SWITCHES); // serviceFakeApi puts `server` back
history.replaceState(null, "", `${path}?${new URLSearchParams({ ...switches, ...query })}`);

async function main(): Promise<void> {
  await import("@/main");
  const text = SWITCHES.get("palette");
  if (text === null) return;
  const { openPalette, paletteIsHere } = await import("@/composables/usePaletteRequest");
  for (let tries = 0; tries < 100 && !paletteIsHere.value; tries += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  openPalette(text);
}

void main();
