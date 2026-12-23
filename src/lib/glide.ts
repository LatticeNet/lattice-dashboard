/**
 * A move on the screen that runs on animation frames, or not at all.
 *
 * A browser runs no animation frame in a page nobody sees, so a glide started
 * there would never arrive: the zoom buttons and the panel's regions did
 * nothing in a background tab. Where nobody sees the move, or the operator
 * asked for reduced motion, it is at its end at once; one that was under way
 * when the page was hidden is brought to its end (finish).
 */
export interface GlideClock {
  now(): number;
  request(step: (now: number) => void): number;
  cancel(id: number): void;
  /** True where a move must not be animated. */
  still(): boolean;
}

export interface Glide {
  /** Call `step` with 0 to 1 over `ms`, the last call always with 1, then `done`. A glide still running is dropped where it is. */
  run(ms: number, step: (t: number) => void, done?: () => void): void;
  /** Stop where it is; `done` is not called. */
  stop(): void;
  /** Go to the end now, and call `done`. */
  finish(): void;
}

export function createGlide(clock: GlideClock): Glide {
  let running: { id: number; step: (t: number) => void; done?: () => void } | null = null;

  function stop(): void {
    if (running) clock.cancel(running.id);
    running = null;
  }
  function end(step: (t: number) => void, done?: () => void): void {
    // Cleared first: `done` may start the next glide.
    stop();
    step(1);
    done?.();
  }
  return {
    stop,
    finish() {
      if (running) end(running.step, running.done);
    },
    run(ms, step, done) {
      stop();
      if (clock.still()) {
        end(step, done);
        return;
      }
      const started = clock.now();
      const own = { id: 0, step, done };
      const frame = (now: number) => {
        const t = Math.max(0, Math.min(1, (now - started) / ms));
        if (t >= 1 || clock.still()) {
          end(step, done);
          return;
        }
        step(t);
        // The step may have stopped this glide or started another.
        if (running === own) own.id = clock.request(frame);
      };
      running = own;
      own.id = clock.request(frame);
    },
  };
}
