import assert from "node:assert/strict";
import { test } from "node:test";

import { createGlide } from "../glide.ts";

/** A page whose frames run only when the test says so. */
function page() {
  const frames = new Map<number, (now: number) => void>();
  const state = { now: 0, still: false, frames };
  let next = 0;
  const glide = createGlide({
    now: () => state.now,
    request: (step) => (frames.set(++next, step), next),
    cancel: (id) => void frames.delete(id),
    still: () => state.still,
  });
  const tick = (ms: number) => {
    state.now += ms;
    const due = [...frames.values()];
    frames.clear();
    for (const step of due) step(state.now);
  };
  return { glide, state, tick };
}

test("a glide steps with the frames and ends on 1, then says so once", () => {
  const { glide, tick, state } = page();
  const seen: number[] = [];
  let done = 0;
  glide.run(200, (t) => seen.push(t), () => (done += 1));
  assert.deepEqual(seen, [], "nothing moves before the first frame");
  tick(50);
  tick(50);
  tick(500);
  assert.deepEqual(seen, [0.25, 0.5, 1]);
  assert.equal(done, 1);
  assert.equal(state.frames.size, 0);
});

test("in a hidden page or with reduced motion the end is there at once, without a frame", () => {
  const { glide, state } = page();
  state.still = true;
  const seen: number[] = [];
  let done = 0;
  glide.run(200, (t) => seen.push(t), () => (done += 1));
  assert.deepEqual({ seen, done, waiting: state.frames.size }, { seen: [1], done: 1, waiting: 0 });
});

test("a glide under way when the page is hidden arrives", () => {
  const { glide, tick, state } = page();
  const seen: number[] = [];
  let done = 0;
  glide.run(200, (t) => seen.push(t), () => (done += 1));
  tick(50);
  glide.finish();
  glide.finish();
  assert.deepEqual({ seen, done, waiting: state.frames.size }, { seen: [0.25, 1], done: 1, waiting: 0 });
});

test("a stopped glide stays where it is and never says it is done; a new one replaces it", () => {
  const { glide, tick } = page();
  const first: number[] = [];
  const second: number[] = [];
  let done = 0;
  glide.run(200, (t) => first.push(t), () => (done += 1));
  tick(50);
  glide.run(100, (t) => second.push(t));
  tick(100);
  assert.deepEqual({ first, second, done }, { first: [0.25], second: [1], done: 0 });
  glide.run(100, () => glide.stop(), () => (done += 1));
  tick(10);
  tick(200);
  assert.equal(done, 0);
});

test("the next glide may start from the end of the last", () => {
  const { glide, tick } = page();
  const seen: number[] = [];
  glide.run(100, () => undefined, () => glide.run(100, (t) => seen.push(t)));
  tick(100);
  tick(100);
  assert.deepEqual(seen, [1]);
});
