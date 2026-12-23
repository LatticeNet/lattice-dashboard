/**
 * Pure model for the names beside the map's marks: which marks get one at a
 * zoom, on which side, and which are left out because they would run into a
 * mark or another name.
 */
import type { PxBox } from "@/views/fleet/fleetMapModel";

/** From this many px per degree on, marks stand apart and their names are drawn; a world view with names is only names. */
export const LABELS_FROM_PX_PER_DEGREE = 8;

/** One mark: where it is in px, how far it reaches, and what its label would say. No name, no label: it only takes room. */
export interface LabelledMark {
  key: string;
  x: number;
  y: number;
  radius: number;
  name?: string;
  services?: readonly string[];
}

export interface MarkLabel {
  key: string;
  /** Where the text starts (or ends, with `anchor` end), and the baseline of its first line. */
  x: number;
  y: number;
  anchor: "start" | "end";
  name: string;
  services: string;
}

const NAME_MAX = 26;
const SERVICES_MAX = 36;
/** Px per character of the 11 px monospace name and the 10 px services; a Chinese character is as wide as it is tall. */
const NAME_ADVANCE = 6.7;
const SERVICE_ADVANCE = 5.6;
const LINE = 13;
const GAP = 6;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function widthOf(text: string, advance: number, full: number): number {
  let width = 0;
  for (const letter of text) width += letter.charCodeAt(0) > 0x2e7f ? full : advance;
  return width;
}

function meet(a: PxBox, b: PxBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * The labels of the marks that have a name, in the order given: the first
 * keeps its place, a later one goes to the other side of its mark or is left
 * out. No label lies over a mark, its own row's or another's.
 */
export function placeLabels(marks: readonly LabelledMark[]): MarkLabel[] {
  const taken: { key: string; box: PxBox }[] = marks.map((mark) => ({
    key: mark.key,
    box: { left: mark.x - mark.radius, right: mark.x + mark.radius, top: mark.y - mark.radius, bottom: mark.y + mark.radius },
  }));
  const labels: MarkLabel[] = [];
  for (const mark of marks) {
    if (!mark.name) continue;
    const name = clip(mark.name, NAME_MAX);
    const services = clip((mark.services ?? []).join(", "), SERVICES_MAX);
    const width = Math.max(widthOf(name, NAME_ADVANCE, 11), widthOf(services, SERVICE_ADVANCE, 10));
    const height = services ? LINE * 2 : LINE;
    for (const anchor of ["start", "end"] as const) {
      const x = anchor === "start" ? mark.x + mark.radius + GAP : mark.x - mark.radius - GAP;
      const top = mark.y - height / 2;
      const box = { left: anchor === "start" ? x : x - width, right: anchor === "start" ? x + width : x, top, bottom: top + height };
      if (taken.some((other) => other.key !== mark.key && meet(box, other.box))) continue;
      labels.push({ key: mark.key, x, y: top + 10, anchor, name, services });
      taken.push({ key: `label ${mark.key}`, box });
      break;
    }
  }
  return labels;
}
