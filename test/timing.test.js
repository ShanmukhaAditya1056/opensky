const test = require("node:test");
const assert = require("node:assert/strict");
const { make } = require("../app/timing");

function setup(on) {
  const lines = [];
  let at = 100;
  const timing = make(
    on,
    () => at,
    (line) => lines.push(line),
  );
  return { timing, lines, wait: (ms) => (at += ms) };
}

test("times are printed only when asked for", () => {
  const { timing, lines, wait } = setup(false);
  timing.start();
  wait(5);
  timing.mark("checked click");
  assert.deepEqual(lines, []);
});

test("each line has the time since the last one and since the start", () => {
  const { timing, lines, wait } = setup(true);
  // Nothing to measure from yet.
  timing.mark("answer done");
  timing.start();
  wait(1200.4);
  timing.mark("Google asked for a step");
  wait(80);
  timing.mark("checked click");
  timing.start();
  wait(7);
  timing.mark("answer done");
  assert.deepEqual(lines, [
    "[timing] Google asked for a step: +1200 ms, 1200 ms total",
    "[timing] checked click: +80 ms, 1280 ms total",
    "[timing] answer done: +7 ms, 7 ms total",
  ]);
});
