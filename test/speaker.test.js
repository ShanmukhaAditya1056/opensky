// Reading replies aloud, with a pretend speech engine. Nothing is played here,
// so this says nothing about how a real voice behaves.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Speaker,
  speakable,
  chunks,
  localVoices,
  pickVoice,
  scriptLanguage,
} = require("../app/speaker");

const voice = (name, lang, localService = true, extra) => ({
  name,
  lang,
  localService,
  voiceURI: name,
  ...extra,
});
const zira = voice("Zira", "en-US", true, { default: true });
const david = voice("David", "en-GB");
const haruka = voice("Haruka", "ja-JP");
const cloud = voice("Cloud", "en-US", false);

function engine(voices = [zira, haruka, cloud]) {
  const listeners = new Set();
  const synth = {
    voices,
    spoken: [],
    cancels: 0,
    getVoices: () => synth.voices,
    speak: (u) => synth.spoken.push(u),
    cancel: () => synth.cancels++,
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
    arrive(list) {
      synth.voices = list;
      for (const fn of [...listeners]) fn();
    },
  };
  class Utterance {
    constructor(text) {
      this.text = text;
    }
  }
  return { synth, Utterance };
}
function setup(t, voices) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let time = 0;
  const states = [];
  const { synth, Utterance } = engine(voices);
  const speaker = new Speaker({
    synth,
    Utterance,
    now: () => time,
    changed: () => states.push(speaker.state),
  });
  const tick = (ms) => {
    time += ms;
    t.mock.timers.tick(ms);
  };
  const say = async (text, options) => {
    speaker.say(text, options);
    await new Promise(setImmediate);
  };
  return { speaker, synth, states, say, tick };
}

test("only voices that say they're on this computer are used", () => {
  const unknown = { ...voice("Unknown", "en-US"), localService: undefined };
  assert.deepEqual(localVoices([zira, cloud, unknown]), [zira]);
  assert.deepEqual(localVoices(undefined), []);
});
test("the chosen voice counts, unless it can't read this language", () => {
  const voices = [zira, david, haruka];
  assert.equal(pickVoice(voices, "David", "", "en-US"), david);
  assert.equal(pickVoice(voices, "David", "ja", "en-US"), haruka);
  assert.equal(pickVoice(voices, "Removed", "", "en-US"), zira);
  assert.equal(pickVoice(voices, "", "en", "en-US"), zira);
  assert.equal(pickVoice(voices, "David", "fr", "en-US"), null);
  assert.equal(pickVoice([], "David", "", "en-US"), null);
  assert.equal(scriptLanguage("これは日本語です"), "ja");
  assert.equal(scriptLanguage("这是中文"), "zh");
  assert.equal(scriptLanguage("Привет"), "ru");
  assert.equal(scriptLanguage("Hello"), "");
});
test("replies are read without their markup, code or secrets", () => {
  const text = speakable(
    [
      "# Budget",
      "You’re **$205 over** this _month_ 🎉.",
      "- Groceries",
      "2) Eating out",
      "| Row | Left |",
      "|---|---:|",
      "| Rent | 0 |",
      "See [the sheet](https://docs.example.com/d/abc?x=1) or https://example.org/a/b.",
      "```js",
      "rm -rf /",
      "```",
      "Key sk-abcdefghijklmnop1234 and 0123456789abcdef0123456789abcdef.",
      "Keep snake_case_name and 2 * 3.",
    ].join("\n"),
    "The code is on screen.",
  );
  assert.equal(
    text,
    [
      "Budget.",
      "You’re $205 over this month .",
      "Groceries.",
      "Eating out.",
      "Row, Left.",
      "Rent, 0.",
      "See the sheet or example.org.",
      "The code is on screen.",
      "Key and .",
      "Keep snake_case_name and 2 * 3.",
    ].join("\n"),
  );
  assert.equal(speakable("🎉\n---\n"), "");
  assert.equal(speakable("क्‍ष می‌روم"), "क्‍ष می‌روم.");
});
test("long replies are cut at sentences and words, in order and bounded", () => {
  const sentence = "This sentence has a few words in it. ";
  const parts = chunks(sentence.repeat(20), 100);
  assert(parts.every((p) => p.length <= 100));
  assert.equal(parts.join(" "), sentence.repeat(20).trim());
  const words = chunks("word ".repeat(100), 40);
  assert(words.every((p) => p.length <= 40 && !/wor$/.test(p)));
  const han = chunks("中".repeat(500), 200);
  assert.deepEqual(
    han.map((p) => p.length),
    [200, 200, 100],
  );
  assert(chunks(sentence.repeat(2000)).join(" ").length <= 5000);
  assert.deepEqual(chunks(""), []);
});
test("a reply is read one part at a time, and only once", async (t) => {
  const { speaker, synth, states, say, tick } = setup(t);
  const text = "One sentence that is long. ".repeat(12);
  await say(text, { rate: "faster", locale: "en-US" });
  assert.equal(speaker.state, "soon");
  assert.equal(synth.spoken.length, 1);
  assert.equal(synth.spoken[0].voice, zira);
  assert.equal(synth.spoken[0].rate, 1.6);
  synth.spoken[0].onstart();
  assert.equal(speaker.state, "speaking");
  await say(text);
  assert.equal(synth.spoken.length, 1, "the same reply doesn't start over");
  synth.spoken[0].onend();
  assert.equal(synth.spoken.length, 2);
  synth.spoken[1].onstart();
  synth.spoken[1].onend();
  assert.equal(speaker.state, "");
  assert.deepEqual(states, ["soon", "speaking", ""]);
  // The end of the sound can still reach the microphone.
  assert(speaker.muted);
  tick(400);
  assert(!speaker.muted);
});
test("Stop clears what's left, and late events change nothing", async (t) => {
  const { speaker, synth, say } = setup(t);
  await say("First reply. ".repeat(30), { locale: "en-US" });
  const old = synth.spoken[0];
  old.onstart();
  speaker.stop();
  assert.equal(speaker.state, "");
  assert(synth.cancels >= 1);
  old.onend();
  old.onerror({ error: "interrupted" });
  old.onstart();
  assert.equal(synth.spoken.length, 1);
  assert.equal(speaker.state, "");
  assert(!speaker.broken);
  await say("A new reply.", { locale: "en-US" });
  old.onend();
  assert.equal(synth.spoken.length, 2);
  assert.equal(speaker.state, "soon");
});
test("Stop before the voices arrive means nothing is ever said", async (t) => {
  const { speaker, synth, say, tick } = setup(t, []);
  await say("Hello.", { locale: "en-US" });
  assert.equal(speaker.state, "soon");
  assert(speaker.muted);
  speaker.stop();
  synth.arrive([zira]);
  tick(5000);
  await new Promise(setImmediate);
  assert.equal(synth.spoken.length, 0);
});
test("voices can arrive late, and none at all stays silent", async (t) => {
  const late = setup(t, []);
  await late.say("Hello.", { locale: "en-US" });
  late.synth.arrive([zira]);
  await new Promise(setImmediate);
  assert.equal(late.synth.spoken[0].voice, zira);
  late.speaker.stop();
  late.synth.voices = [cloud];
  await late.say("Again.", { locale: "en-US" });
  assert.equal(late.synth.spoken.length, 1, "never a voice from elsewhere");
  assert.equal(late.speaker.state, "");
});
test("an engine that fails or says nothing lets go of the microphone", async (t) => {
  const { speaker, synth, say, tick } = setup(t);
  await say("Hello.", { locale: "en-US" });
  synth.spoken[0].onerror({ error: "synthesis-failed" });
  assert.equal(speaker.state, "");
  assert(speaker.broken);
  await say("Silent.", { locale: "en-US" });
  assert(!speaker.broken);
  tick(5000);
  assert.equal(speaker.state, "");
  assert(speaker.broken);
  await say("Stuck.", { locale: "en-US" });
  synth.spoken.at(-1).onstart();
  tick(60000);
  assert.equal(speaker.state, "");
  tick(400);
  assert(!speaker.muted);
});
test("without a speech engine nothing happens", () => {
  const speaker = new Speaker({});
  speaker.say("Hello.");
  speaker.stop();
  assert.equal(speaker.state, "");
  assert(!speaker.muted);
  assert.deepEqual(speaker.voices(), []);
});
test("reading replies is off until someone chooses it", () => {
  const { setOption } = require("../app/options");
  assert.equal(setOption({}, "readReplies", true).readReplies, true);
  assert.equal(setOption({ a: 1 }, "readVoice", "Zira").a, 1);
  assert.equal(setOption({}, "readRate", "slower").readRate, "slower");
  for (const [name, value] of [
    ["readReplies", "yes"],
    ["readVoice", 3],
    ["readVoice", "x".repeat(201)],
    ["readRate", "warp"],
    ["readRate", 1.25],
    ["readVolume", 1],
  ])
    assert.throws(() => setOption({}, name, value), /couldn’t be changed/);
});
test("an engine that throws lets go of the microphone too", async (t) => {
  const { speaker, synth, say, tick } = setup(t);
  synth.speak = () => {
    throw TypeError("Failed to set the voice");
  };
  await say("Hello.", { locale: "en-US" });
  assert.equal(speaker.state, "");
  assert(speaker.broken);
  tick(400);
  assert(!speaker.muted);
});

// main.js can't be loaded in a test, so these run its own lines on their own.
function fromMain(start, end, sandbox) {
  const main = require("node:fs")
    .readFileSync(require.resolve("../app/main"), "utf8")
    .replace(/\r\n/g, "\n");
  const from = main.indexOf(start);
  assert(from >= 0, "main.js no longer has " + start);
  const to = main.indexOf(end, from) + end.length;
  require("node:vm").runInNewContext(main.slice(from, to), sandbox);
}
test("half-heard words are dropped when a reading starts", () => {
  const { Speech } = require("../app/speech");
  const submitted = [];
  const speech = new Speech(
    () => {},
    (audio) => submitted.push(audio),
  );
  const block = (level) => {
    const data = Buffer.alloc(960);
    for (let i = 0; i < data.length; i += 2) data.writeInt16LE(level, i);
    return data;
  };
  const push = (level, times) => {
    for (let i = 0; i < times; i++) speech.push(block(level));
  };
  const handlers = {};
  fromMain('ipcMain.on("reading"', "\n});\n", {
    ipcMain: { on: (name, fn) => (handlers[name] = fn) },
    fromBar: (event) => event.bar === true,
    live: { speech },
  });
  push(12000, 40);
  assert(speech.parts.length > 0);
  // Only Opensky's own bar can ask.
  handlers.reading({ bar: false });
  assert(speech.parts.length > 0);
  handlers.reading({ bar: true });
  assert.equal(speech.parts.length, 0);
  push(0, 200);
  assert.equal(submitted.length, 0);
});
test("the bar is told when it's hidden", () => {
  const sent = [];
  let hidden;
  fromMain('bar.on("hide"', "\n", {
    bar: { on: (_, fn) => (hidden = fn) },
    ui: (name) => sent.push(name),
  });
  hidden();
  assert.deepEqual(sent, ["hidden"]);
});
