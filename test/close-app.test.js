const test = require("node:test");
const assert = require("node:assert/strict");
const { closeApp } = require("../app/close-app");
const { local, modelSteps, nextLook, validate } = require("../app/commands");

test("“close edge” names the app, and only listed apps", () => {
  for (const said of [
    "Close Edge.",
    "close microsoft edge",
    "Can you close the Edge app?",
    "quit edge",
  ])
    assert.deepEqual(
      local(said, "en", "win32"),
      { action: "close", text: "edge" },
      said,
    );
  for (const said of ["close this", "close tab", "close the window"])
    assert.notEqual(local(said, "en", "win32")?.action, "close", said);
  assert.notEqual(local("close edge", "en", "darwin")?.action, "close");
  const [step] = validate([{ action: "close", text: "Antigravity IDE" }]);
  assert.equal(step.text, "antigravity");
  assert.throws(() => validate([{ action: "close", text: "opensky" }]));
});

test("nothing follows closing an app before the AI looks again", () => {
  const close = { action: "close", text: "edge" };
  assert.equal(nextLook([close, { action: "press", text: "enter" }]), 1);
  assert.equal(nextLook([{ action: "click", x: 1, y: 1 }, close]), 1);
});

test("only the top window of the named app is asked to close", () => {
  const asked = [];
  const desktop = (...programs) => ({
    openWindows: () => programs.map((program, window) => ({ window, program })),
    askToClose: (window) => (asked.push(window), true),
  });
  // The one in front is another program, and stays.
  closeApp("edge", desktop("Antigravity IDE.exe", "MSEdge.exe", "msedge.exe"));
  assert.deepEqual(asked, [1]);
  assert.equal(closeApp("edge", desktop("Antigravity IDE.exe")).open, false);
  assert.deepEqual(asked, [1]);
});
