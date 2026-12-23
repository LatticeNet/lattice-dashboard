/**
 * Times the Map page while it moves (`?bench=1` on dev/fleet-map.html).
 *
 * It sends the same events a hand would, one per animation frame, and reports
 * two numbers per run: the time between frames, which is what the eye sees
 * and never goes under the screen's own interval, and the work one event
 * causes until the DOM and the canvas are up to date, which says how much
 * room is left. The browser's own painting after that is only in the first.
 *
 *   flat map:  drag at the smallest zoom, zoom in and out, drag at the deepest
 *   globe:     turn, zoom in and out
 *
 * Open the page at the size to be measured, in front and with the developer
 * tools closed: a hidden or a watched page is not the page an operator has.
 * Results are printed over the map and kept on window.__mapBench.
 */
import { nextTick } from "vue";

interface Run {
  run: string;
  frames: number;
  frameMedian: number;
  frameP95: number;
  frameWorst: number;
  workMedian: number;
  workP95: number;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
const at = (sorted: number[], share: number) => Math.round((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0) * 10) / 10;

async function time(run: string, frames: number, act: (index: number) => void): Promise<Run> {
  const between: number[] = [];
  const work: number[] = [];
  let last = await frame();
  for (let index = 0; index < frames; index += 1) {
    const started = performance.now();
    act(index);
    await nextTick();
    work.push(performance.now() - started);
    const now = await frame();
    between.push(now - last);
    last = now;
  }
  between.sort((a, b) => a - b);
  work.sort((a, b) => a - b);
  return { run, frames, frameMedian: at(between, 0.5), frameP95: at(between, 0.95), frameWorst: at(between, 1), workMedian: at(work, 0.5), workP95: at(work, 0.95) };
}

export async function runMapBench(): Promise<void> {
  // The fleet, the services, the lines and the cable file have to be there first.
  await wait(2500);
  const svg = document.querySelector<SVGSVGElement>('[data-testid="fleet-map"], [data-testid="fleet-globe"]');
  if (!svg) return;
  // A synthetic pointer cannot be captured, and the browser throws when asked to.
  svg.setPointerCapture = () => undefined;
  const box = svg.getBoundingClientRect();
  const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  const point = (type: string, x: number, y: number) =>
    svg.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0, buttons: 1, clientX: x, clientY: y }));
  const wheel = (delta: number) => svg.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: delta, clientX: middle.x, clientY: middle.y }));
  const drag = async (run: string, step: number) => {
    point("pointerdown", middle.x, middle.y);
    const result = await time(run, 180, (index) => point("pointermove", middle.x + (index + 1) * step, middle.y + Math.sin(index / 12) * 60));
    point("pointerup", middle.x, middle.y);
    await wait(300);
    return result;
  };

  const runs: Run[] = [];
  runs.push(await drag("drag, opening view", 7));
  runs.push(await time("zoom in", 120, () => wheel(-16)));
  await wait(1500);
  runs.push(await drag("drag, zoomed in", 7));
  runs.push(await time("zoom out", 120, () => wheel(16)));

  const size = `${window.innerWidth}x${window.innerHeight} at ${window.devicePixelRatio}x`;
  (window as unknown as { __mapBench: unknown }).__mapBench = { size, runs };
  console.table(runs);
  const out = document.createElement("pre");
  out.dataset.testid = "map-bench";
  out.className = "fixed left-3 top-1/3 z-[100] rounded-md border border-border bg-card p-3 font-mono text-xs text-card-foreground shadow-lg";
  out.textContent = [
    `${size}, ms`,
    "run                  frame p50    p95  worst   work p50    p95",
    ...runs.map((run) => `${run.run.padEnd(20)} ${String(run.frameMedian).padStart(9)} ${String(run.frameP95).padStart(6)} ${String(run.frameWorst).padStart(6)} ${String(run.workMedian).padStart(10)} ${String(run.workP95).padStart(6)}`),
  ].join("\n");
  document.body.append(out);
}
