/**
 * Loads the map's data files when a map first needs them, each once per
 * session. They are the console's own static files (Vite gives them a hashed
 * name under /assets), so the strict CSP's connect-src 'self' covers the read.
 * A failed read is forgotten, so asking again tries again.
 */
import cablesUrl from "./data/submarine-cables.json?url";
import coastlineUrl from "./data/coastline-50m.json?url";
import pacificUrl from "./data/pacific-cables.json?url";

import { readCables, readCoastline, withLandedCables, type CableFile, type CableLayer, type Coastline, type CoastlineFile, type LandedCableFile } from "./mapData";

const TIMEOUT_MS = 20_000;

function once<File, Data>(url: string, read: (file: File) => Data): () => Promise<Data> {
  let held: Promise<Data> | undefined;
  return () => {
    held ??= fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json() as Promise<File>;
      })
      .then(read)
      .catch((error: unknown) => {
        held = undefined;
        throw error;
      });
    return held;
  };
}

const loadRoutes = once<CableFile, CableLayer>(cablesUrl, readCables);
const loadLanded = once<LandedCableFile, LandedCableFile>(pacificUrl, (file) => file);
let joined: Promise<CableLayer> | undefined;
/** Both cable files as one layer. */
export function loadCables(): Promise<CableLayer> {
  joined ??= Promise.all([loadRoutes(), loadLanded()])
    .then(([layer, landed]) => withLandedCables(layer, landed))
    .catch((error: unknown) => {
      joined = undefined;
      throw error;
    });
  return joined;
}
export const loadFineCoastline = once<CoastlineFile, Coastline>(coastlineUrl, readCoastline);
