// An AI scroll has to be short enough for the pictures before and after it to
// overlap, or nobody can tell whether the page moved.
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const { inReach, validate } = require("../app/commands");

const scroll = (dy) => ({ action: "scroll", dy, effect: "none" });

test("a long scroll is cut to one that can be confirmed", () => {
  const wait = { action: "wait", seconds: 1 };
  const steps = [scroll(3000), scroll(-1500), scroll(360), scroll(-120), wait];
  assert.deepEqual(inReach(steps), [
    scroll(360),
    scroll(-360),
    scroll(360),
    scroll(-120),
    wait,
  ]);
  assert.equal(steps[0].dy, 3000, "the AI's own call stays as it was");
  validate(inReach([scroll(3000)]));
});

test("a long sideways scroll is cut the same way", () => {
  const side = (dx) => ({ action: "scroll", dx, effect: "none" });
  const steps = [side(3000), side(-1500), side(120)];
  assert.deepEqual(inReach(steps), [side(360), side(-360), side(120)]);
});

test("only the AI's scrolls are cut, not what somebody typed", async () => {
  // main.js can't be loaded in a test, so this runs its own act().
  const main = fs
    .readFileSync(require.resolve("../app/main"), "utf8")
    .replace(/\r\n/g, "\n");
  const from = main.indexOf("async function act(");
  const sent = [];
  const sandbox = {
    validate,
    inReach,
    acted: false,
    lesson: undefined,
    runBatch: async (steps) => sent.push(steps[0].dy),
  };
  vm.createContext(sandbox);
  vm.runInContext(main.slice(from, main.indexOf("\n}\n", from) + 3), sandbox);
  await sandbox.act([scroll(2000)]);
  await sandbox.act([scroll(2000)], true);
  assert.deepEqual(sent, [360, 2000]);
});
