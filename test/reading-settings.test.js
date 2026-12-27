// The settings for reading replies aloud: the real bar, settings and builders,
// with a pretend page and speech engine. It can't show how the rows look.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const { language, translate } = require("../app/i18n");

// Only as much of a page as these scripts touch.
function fakePage() {
  const ids = new Map();
  const matches = (node, selector) =>
    selector.split(",").some((one) => {
      const [, tag, name, attribute, value] = one
        .trim()
        .match(/^(\w*)(?:\.([\w-]+))?(?:\[([\w-]+)(?:="?([^"\]]*)"?)?\])?$/);
      return (
        (!tag || node.localName === tag) &&
        (!name || node.className.split(" ").includes(name)) &&
        (!attribute ||
          (attribute in node.attributes &&
            (value === undefined || node.attributes[attribute] === value)))
      );
    });
  function element(localName) {
    const classes = new Set();
    return {
      localName,
      className: "",
      attributes: {},
      children: [],
      dataset: {},
      style: { setProperty() {} },
      value: "",
      hidden: false,
      scrollTop: 0,
      offsetHeight: 0,
      offsetWidth: 80,
      classList: {
        toggle: (name, on) => classes[on ? "add" : "delete"](name),
        remove: (name) => classes.delete(name),
      },
      append(...nodes) {
        for (const node of nodes) {
          if (typeof node === "object") node.parent = this;
          this.children.push(node);
        }
      },
      replaceChildren(...nodes) {
        this.children = [];
        this.append(...nodes);
      },
      remove() {
        this.parent.children = this.parent.children.filter((c) => c !== this);
      },
      contains(node) {
        return this === node || this.all().includes(node);
      },
      all() {
        return this.children
          .filter((c) => typeof c === "object")
          .flatMap((c) => [c, ...c.all()]);
      },
      querySelector(selector) {
        return this.all().find((c) => matches(c, selector)) ?? null;
      },
      querySelectorAll(selector) {
        return this.all().filter((c) => matches(c, selector));
      },
      get textContent() {
        return this.children
          .map((c) => (typeof c === "string" ? c : c.textContent))
          .join("");
      },
      set textContent(text) {
        this.children = text ? [String(text)] : [];
      },
      setAttribute(name, value) {
        this.attributes[name] = String(value);
      },
      getAttribute(name) {
        return this.attributes[name] ?? null;
      },
      removeAttribute(name) {
        delete this.attributes[name];
      },
      addEventListener() {},
      matches: () => false,
      getContext: () => ({ measureText: (t) => ({ width: t.length * 7 }) }),
      getBoundingClientRect: () => ({ top: 0, bottom: 0 }),
      focus() {
        document.activeElement = this;
      },
    };
  }
  const document = {
    activeElement: null,
    documentElement: element("html"),
    createElement: element,
    createElementNS: (_, name) => element(name),
    querySelector: () => null,
    getElementById(id) {
      if (!ids.has(id)) {
        const node = element("div");
        node.hidden = ["sheet", "settings"].includes(id);
        ids.set(id, node);
      }
      return ids.get(id);
    },
  };
  return document;
}

const local = (name, lang) => ({
  name,
  lang,
  localService: true,
  voiceURI: name,
});
const installed = [
  local("Zira", "en-US"),
  local("Haruka", "ja-JP"),
  { ...local("Cloud", "en-US"), localService: false },
];

const tick = () => new Promise(setImmediate);

async function settingsPage(t, { voices = installed, ...saved } = {}) {
  const document = fakePage();
  const calls = [];
  const listeners = new Set();
  const synth = {
    voices,
    spoken: [],
    cancels: 0,
    getVoices: () => synth.voices,
    speak: (part) => synth.spoken.push(part),
    cancel: () => synth.cancels++,
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
    arrive(list) {
      synth.voices = list;
      for (const fn of [...listeners]) fn();
    },
  };
  const prefs = {
    platform: "win32",
    locale: "en-US",
    language: "auto",
    languages: [],
    provider: "gemini",
    hears: "ai",
    voice: true,
    permissions: {},
    readReplies: false,
    readVoice: "",
    readRate: "normal",
    ...saved,
  };
  const page = { fail: null };
  const sandbox = {
    document,
    window: { addEventListener() {} },
    screen: { availHeight: 900 },
    getComputedStyle: () => ({ font: "14px sans-serif" }),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
    ResizeObserver: class {
      observe() {}
    },
    Wave: class {
      start() {}
      stop() {}
      set() {}
    },
    speechSynthesis: synth,
    SpeechSynthesisUtterance: class {
      constructor(text) {
        this.text = text;
      }
    },
    language,
    translate,
    tr: (text, values) => translate(language(prefs.locale), text, values),
    setUiLanguage() {},
    sky: {
      send() {},
      on() {},
      async invoke(name, ...args) {
        // The page is drawn from `prefs` here, not from the first load.
        if (name === "settings") return new Promise(() => {});
        calls.push([name, ...args]);
        if (name !== "set") return;
        if (page.fail) throw Error(page.fail);
        prefs[args[0]] = args[1];
        return { ...prefs };
      },
    },
  };
  vm.createContext(sandbox);
  for (const name of ["ai.js", "ui.js", "speaker.js", "bar.js", "settings.js"])
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, "../app", name), "utf8"),
      sandbox,
      { filename: name },
    );
  const run = (code) => vm.runInContext(code, sandbox);
  sandbox.saved = { ...prefs };
  run("applyPrefs(saved); openSettings('voice')");
  await tick();
  t.after(() => run("speaker.stop()"));
  const settings = document.getElementById("settings");
  const buttons = () => settings.querySelectorAll("button");
  const find = (text) =>
    buttons().find((b) => b.textContent.startsWith(text)) ?? null;
  const press = async (text) => {
    const button = find(text);
    assert(button, "no button “" + text + "” on " + run("page"));
    await button.onclick();
    await tick();
  };
  return {
    calls,
    synth,
    run,
    find,
    press,
    text: () => settings.textContent,
    state: () => run("speaker.state"),
    fail: (message) => (page.fail = message),
  };
}

test("reading replies is off, and one press saves it", async (t) => {
  const { find, press, calls, text } = await settingsPage(t);
  const toggle = () => find("Read replies aloud");
  assert.equal(toggle().getAttribute("aria-checked"), "false");
  assert.equal(find("Preview"), null);
  assert.equal(find("Reading voice"), null);
  await press("Read replies aloud");
  assert.deepEqual(calls, [["set", "readReplies", true]]);
  assert.equal(toggle().getAttribute("aria-checked"), "true");
  assert.match(text(), /With a voice on this PC/);
  assert.match(text(), /Reading voiceAutomatic, normal speed/);
  assert.match(text(), /ignores the microphone while it reads/);
  assert(find("Preview"));
});

test("a setting that can't be saved goes back and says why", async (t) => {
  const { find, press, fail, text } = await settingsPage(t);
  fail("Disk is full.");
  await assert.rejects(press("Read replies aloud"), /Disk is full/);
  assert.equal(
    find("Read replies aloud").getAttribute("aria-checked"),
    "false",
  );
  assert.match(text(), /Disk is full/);
});

test("Preview reads the sample, and becomes Stop while it does", async (t) => {
  const { press, find, synth, state, text } = await settingsPage(t, {
    readReplies: true,
    readVoice: "Zira",
    readRate: "faster",
  });
  await press("Preview");
  const [part] = synth.spoken;
  assert.equal(part.text, "This is how replies will sound.");
  assert.equal(part.voice.name, "Zira");
  assert.equal(part.rate, 1.6);
  part.onstart();
  assert.match(text(), /Playing/);
  await press("Stop");
  assert.equal(state(), "");
  assert(find("Preview"));
  assert.equal(synth.spoken.length, 1);
});

test("a voice that fails says so and offers another try", async (t) => {
  const { press, find, synth, text } = await settingsPage(t, {
    readReplies: true,
  });
  await press("Preview");
  synth.spoken[0].onerror({ error: "synthesis-failed" });
  assert.match(text(), /The voice stopped working/);
  await press("Try again");
  assert.equal(synth.spoken.length, 2);
  synth.spoken[1].onstart();
  assert.doesNotMatch(text(), /stopped working/);
  assert(find("Stop"));
});

// The sample is read the way a reply would be, whatever the window speaks.
for (const [locale, reply, button, voice, said] of [
  ["en-US", "ko", "Preview", "Yuna", "답변은 이렇게 들립니다."],
  ["ko-KR", "en", "미리 듣기", "Zira", "This is how replies will sound."],
  ["zh-CN", "en", "预览", "Zira", "This is how replies will sound."],
  // No Japanese words for it, so the Japanese voice reads the English ones.
  ["en-US", "ja", "Preview", "Haruka", "This is how replies will sound."],
])
  test(`Preview is heard with ${locale} windows and ${reply} replies`, async (t) => {
    const { press, synth } = await settingsPage(t, {
      voices: [...installed, local("Yuna", "ko-KR")],
      locale,
      language: reply,
      readReplies: true,
    });
    await press(button);
    assert.equal(synth.spoken.length, 1);
    assert.equal(synth.spoken[0].voice.name, voice);
    assert.equal(synth.spoken[0].text, said);
  });

for (const [name, leave] of [
  ["turning reading off", (p) => p.press("Read replies aloud")],
  ["opening another page", (p) => p.run("go('reading')")],
  ["closing Settings", (p) => p.run("closeSettings()")],
])
  test(`${name} ends the sample`, async (t) => {
    const page = await settingsPage(t, { readReplies: true });
    await page.press("Preview");
    page.synth.spoken[0].onstart();
    const cancels = page.synth.cancels;
    await leave(page);
    assert.equal(page.state(), "");
    assert(page.synth.cancels > cancels);
  });

test("only voices on this computer can be chosen", async (t) => {
  const { press, find, calls, text } = await settingsPage(t, {
    readReplies: true,
    readVoice: "Removed",
  });
  await press("Reading voice");
  assert.equal(find("Automatic").ariaChecked, "true");
  assert(find("Zira"));
  assert.match(text(), /HarukaJapanese/);
  assert.equal(find("Cloud"), null);
  await press("Haruka");
  assert.deepEqual(calls.at(-1), ["set", "readVoice", "Haruka"]);
  assert.equal(find("Haruka").ariaChecked, "true");
  await press("Faster");
  assert.deepEqual(calls.at(-1), ["set", "readRate", "faster"]);
  assert.equal(find("Faster").ariaChecked, "true");
});

test("without a voice for the language, the page offers to add one", async (t) => {
  const { press, find, calls, text } = await settingsPage(t, {
    voices: [installed[2]],
    readReplies: true,
  });
  assert.match(text(), /This PC has no voice for English/);
  assert.match(text(), /Replies still appear as text/);
  assert.equal(find("Preview"), null);
  await press("Add a voice");
  assert.deepEqual(calls, [["permissions", "voices"]]);
});

test("voices that arrive late are drawn into the open page", async (t) => {
  const { synth, find, text } = await settingsPage(t, {
    voices: [],
    readReplies: true,
  });
  assert.doesNotMatch(text(), /has no voice/);
  synth.arrive(installed);
  await tick();
  assert(find("Preview"));
});
