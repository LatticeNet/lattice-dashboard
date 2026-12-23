/**
 * Loads the map's two data files when a map first needs them, each once per
 * session. They are the console's own static files (Vite gives them a hashed
 * name under /assets), so the strict CSP's connect-src 'self' covers the read.
 * A failed read is forgotten, so asking again tries again.
 */
import cablesUrl from "./data/submarine-cables.json?url";
import coastlineUrl from "./data/coastline-50m.json?url";

import { readCables, readCoastline, type CableFile, type CableLayer, type Coastline, type CoastlineFile } from "./mapData";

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

export const loadCables = once<CableFile, CableLayer>(cablesUrl, readCables);
export const loadFineCoastline = once<CoastlineFile, Coastline>(coastlineUrl, readCoastline);
