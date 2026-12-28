const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { translate } = require("../app/i18n");
const tr = (text, values) => translate("en", text, values);

// The real question with a pretend window, clock and shortcut.
function ask(options) {
  const ipcMain = new EventEmitter();
  const state = { now: 1000, pages: 0, presses: 0 };
  class BrowserWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: {},
      setWindowOpenHandler() {},
      send: (name) => (state.pages += name === "page"),
    });
    constructor() {
      super();
      state.panel = this;
    }
    isDestroyed = () => !!this.gone;
    destroy = () => (this.gone = true);
    getBounds = () => ({});
    setBounds() {}
    showInactive() {}
    setContentProtection() {}
    loadFile = async () => {};
  }
  const area = { x: 0, y: 0, width: 1440, height: 900 };
  const electron = {
    BrowserWindow,
    ipcMain,
    globalShortcut: {
      register: (_, pressed) => (state.press = pressed),
      unregister() {},
    },
    screen: { getPrimaryDisplay: () => ({ workArea: area }) },
  };
  const filename = require.resolve("../app/controls/review");
  const load = createRequire(filename);
  const module = { exports: {} };
  compileFunction(
    readFileSync(filename, "utf8"),
    ["require", "module", "__dirname", "performance"],
    { filename },
  )(
    (name) =>
      name === "electron"
        ? electron
        : name === "../visibility"
          ? { everywhere() {}, onTop() {} }
          : load(name),
    module,
    "",
    { now: () => state.now },
  );
  const { signal } = new AbortController();
  const step = { action: "type", text: "A long text. ".repeat(200) };
  state.answer = "open";
  state.clicks = [];
  module.exports
    .approve({ step, signal, kind: "send", remember: options?.remember }, tr, {
      onShortcut: () => state.presses++,
      onClick: (yes) => state.clicks.push(yes),
      ...options,
    })
    .then((allowed) => (state.answer = allowed));
  const { webContents } = state.panel;
  const event = { sender: webContents, senderFrame: webContents.mainFrame };
  state.tell = (name, ...args) => ipcMain.emit(name, event, ...args);
  state.tell("opensky:painted", 300);
  state.after = async (ms) => {
    state.now += ms;
    state.press();
    await new Promise(setImmediate);
    return state.answer;
  };
  return state;
}

test("the keys that allow an action turn the pages of a long text first", async () => {
  const question = ask();
  assert.equal(await question.after(500), "open");
  assert.equal(await question.after(1500), "open");
  assert.equal(question.pages, 2);
  question.tell("opensky:read");
  assert.equal(await question.after(1500), true);
  // Each press belongs to the question, not to the app below it.
  assert.equal(question.presses, 3);
});

test("keys that are held down never allow a text that nobody read", async () => {
  const question = ask();
  await question.after(500);
  question.tell("opensky:read");
  // The first repeat can take a second, and the others follow quickly.
  for (const ms of [990, 33, 33, 500, 33])
    assert.equal(await question.after(ms), "open");
  assert.equal(await question.after(1000), true);
});

test("a short text needs only one press", async () => {
  const question = ask();
  question.tell("opensky:read");
  assert.equal(await question.after(500), true);
  assert.equal(question.pages, 0);
});

const settled = () => new Promise(setImmediate);
const click = async (question, answer, ms = 500) => {
  question.now += ms;
  question.tell("opensky:review", answer);
  await settled();
  return question.answer;
};

test("“don’t ask again” needs the same wait and reading as “Allow”", async () => {
  const question = ask({ remember: true });
  assert.equal(await click(question, "remember"), "open");
  question.tell("opensky:read");
  assert.equal(await click(question, "remember", 0), "remember");
  // Opensky's own click, not the person taking over.
  assert.deepEqual(question.clicks, [true, true]);
  const early = ask({ remember: true });
  early.tell("opensky:read");
  assert.equal(await click(early, "remember", 100), "open");
});

test("a question that didn’t offer it can’t be remembered", async () => {
  const question = ask();
  question.tell("opensky:read");
  assert.equal(await click(question, "remember"), false);
  assert.deepEqual(question.clicks, [false]);
});

test("the shortcut and voice allow one action only", async () => {
  const keys = ask({ remember: true });
  keys.tell("opensky:read");
  assert.equal(await keys.after(500), true);
  let say;
  const voice = ask({
    remember: true,
    listen: ({ answer }) => ((say = answer), { close() {} }),
  });
  voice.tell("opensky:read");
  say(true);
  await settled();
  assert.equal(voice.answer, true);
});
