/**
 * Opens the console at the tab of names, or at another page the switches name
 * (dev/namesFakeApi.ts lists them), at its real address, which reloads as it is.
 */
import { NAMES_SWITCHES } from "./namesSwitches";
import { servicePath } from "@/components/services/serviceRoutes";

const BARK = "service:node_001/systemd/bark-server.service";
const PAGES: Record<string, [path: string, query?: Record<string, string>]> = {
  service: [servicePath(BARK)!],
  list: ["/services"],
};
const [path, query = {}] = PAGES[NAMES_SWITCHES.get("page") ?? ""] ?? ["/services", { view: "names" }];
history.replaceState(null, "", `${path}?${new URLSearchParams({ ...Object.fromEntries(NAMES_SWITCHES), ...query })}`);

async function main(): Promise<void> {
  await import("@/main");
  const text = NAMES_SWITCHES.get("palette");
  if (text === null) return;
  const { openPalette, paletteIsHere } = await import("@/composables/usePaletteRequest");
  for (let tries = 0; tries < 100 && !paletteIsHere.value; tries += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  openPalette(text);
}

void main();
