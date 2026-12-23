/**
 * Geometry shared by the two map data builds (submarine cables, coastline).
 * Points are [lon, lat] in degrees. No dependencies, so the builds run on a
 * bare Node and the tests import these directly.
 */

const RAD = Math.PI / 180;

/** Great-circle distance in kilometres. */
export function kilometres([lon1, lat1], [lon2, lat2]) {
  const h = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lineKilometres(line) {
  let total = 0;
  for (let i = 1; i < line.length; i += 1) total += kilometres(line[i - 1], line[i]);
  return total;
}

/**
 * Cut a line where it crosses the 180th meridian. Two neighbours more than
 * half the world apart in longitude are on either side of it: the line ends
 * on the meridian at the crossing's latitude and starts again on the other
 * side, so no piece is ever drawn across the whole map.
 */
export function splitAtAntimeridian(line) {
  const pieces = [];
  let piece = [line[0]];
  for (let i = 1; i < line.length; i += 1) {
    const [lon1, lat1] = line[i - 1];
    const [lon2, lat2] = line[i];
    if (Math.abs(lon2 - lon1) > 180) {
      const edge = lon1 > 0 ? 180 : -180;
      const span = 360 - Math.abs(lon2 - lon1);
      const t = span > 0 ? Math.abs(edge - lon1) / span : 0;
      const lat = lat1 + (lat2 - lat1) * t;
      if (Math.abs(lon1) !== 180) piece.push([edge, lat]);
      if (piece.length > 1) pieces.push(piece);
      piece = Math.abs(lon2) === 180 ? [] : [[-edge, lat]];
    }
    piece.push(line[i]);
  }
  if (piece.length > 1) pieces.push(piece);
  return pieces;
}

/** Douglas-Peucker in degrees; the ends stay. Iterative, for rings of tens of thousands of points. */
export function simplify(line, tolerance) {
  if (line.length < 3) return line;
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop();
    const [x1, y1] = line[from];
    const dx = line[to][0] - x1;
    const dy = line[to][1] - y1;
    const length2 = dx * dx + dy * dy;
    let worst = 0;
    let at = -1;
    for (let i = from + 1; i < to; i += 1) {
      const px = line[i][0] - x1;
      const py = line[i][1] - y1;
      const t = length2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / length2)) : 0;
      const off = Math.hypot(px - t * dx, py - t * dy);
      if (off > worst) {
        worst = off;
        at = i;
      }
    }
    if (worst > tolerance) {
      keep[at] = 1;
      stack.push([from, at], [at, to]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

/** Flat integers: the first point, then steps, in units of 1/precision degree. A step of nothing is dropped. */
export function encodeLine(line, precision) {
  const out = [];
  let px = 0;
  let py = 0;
  for (const [lon, lat] of line) {
    const x = Math.round(lon * precision);
    const y = Math.round(lat * precision);
    if (out.length && x === px && y === py) continue;
    out.push(x - px, y - py);
    px = x;
    py = y;
  }
  return out;
}

const pointKey = ([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)}`;

/**
 * Join lines that share an end into longer ones. An end where three or more
 * meet (a branching unit) stays an end of each.
 */
export function joinLines(lines) {
  const pool = lines.filter((line) => line.length > 1).map((line) => [...line]);
  const degree = new Map();
  for (const line of pool) for (const end of [line[0], line[line.length - 1]]) degree.set(pointKey(end), (degree.get(pointKey(end)) ?? 0) + 1);
  const out = [];
  while (pool.length) {
    let line = pool.pop();
    for (let grown = true; grown; ) {
      grown = false;
      const head = pointKey(line[0]);
      const tail = pointKey(line[line.length - 1]);
      if (head === tail) break;
      for (let i = 0; i < pool.length; i += 1) {
        const other = pool[i];
        const first = pointKey(other[0]);
        const last = pointKey(other[other.length - 1]);
        const at = [tail, head].find((key) => degree.get(key) === 2 && (first === key || last === key));
        if (!at) continue;
        if (at === tail) line = [...line, ...(first === at ? other : [...other].reverse()).slice(1)];
        else line = [...(last === at ? other : [...other].reverse()).slice(0, -1), ...line];
        pool.splice(i, 1);
        grown = true;
        break;
      }
    }
    out.push(line);
  }
  return out;
}

/** Whether a point is inside any of the rings of one polygon (holes flip it back out). */
export function insideRings([lon, lat], rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[j];
      if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside;
    }
  }
  return inside;
}

/** Kilometres from a point to the nearest edge of the rings; good at the short distances it is asked for. */
export function kilometresToRings([lon, lat], rings) {
  const kx = Math.cos(lat * RAD) * 111.32;
  const ky = 110.57;
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i += 1) {
      const ax = (ring[i - 1][0] - lon) * kx;
      const ay = (ring[i - 1][1] - lat) * ky;
      const dx = (ring[i][0] - lon) * kx - ax;
      const dy = (ring[i][1] - lat) * ky - ay;
      const length2 = dx * dx + dy * dy;
      const t = length2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}
