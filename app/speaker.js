// Reads a reply aloud with a voice on this computer, using the speech engine
// that's built into the window. Nothing here sends text anywhere.
// Windows voices move in coarse steps: anything from 0.8 to 1.25 sounds the
// same as normal.
const rates = { slower: 0.6, normal: 1, faster: 1.6 };
// Enough for several minutes. The whole reply stays on screen.
const longest = 5000;
// The last of the sound can still be on its way into the microphone.
const tail = 300;

const emoji =
  /(?![©®™])\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*/gu;
// Keys and other long codes. Nobody wants to hear one, and others might.
const secret =
  /\b(?:sk|pk|ghp|gho|xox[abp]|AIza)[-_A-Za-z0-9]{12,}|(?=[A-Za-z0-9_+=-]*\d)[A-Za-z0-9_+=-]{32,}/g;

function line(text) {
  let out = text.trim();
  // Rules and the line under a table's headings carry no words.
  if (/^[-*_=|: ]*$/.test(out)) return "";
  if (out.startsWith("|"))
    out = out
      .split("|")
      .map((cell) => cell.trim())
      .filter(Boolean)
      .join(", ");
  out = out
    .replace(/^(?:#{1,6}|>+|[-*+•]|\d+[.)])\s+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    // Only the name of a site is worth hearing.
    .replace(
      /\bhttps?:\/\/(?:www\.)?([^/\s?#)]+)[^\s)]*?(?=[.,;:!?)]?(?:\s|$))/g,
      "$1",
    )
    .replace(secret, "")
    .replace(/\*\*|__(?=\S)|(?<=\S)__|~~|`/g, "")
    .replace(/(?<![\p{L}\p{N}])[*_](?=\S)|(?<=\S)[*_](?![\p{L}\p{N}])/gu, "")
    .replace(emoji, "")
    .replace(/[^\S\n]+/g, " ")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(out)) return "";
  // Give a list item or a heading its pause.
  return /[\p{L}\p{M}\p{N}]$/u.test(out) ? out + "." : out;
}
// What of a reply is worth hearing. `code` is said in place of a block of code.
function speakable(text, code = "") {
  return String(text ?? "")
    .replace(/```[\s\S]*?(?:```|$)/g, code ? "\n" + code + "\n" : "\n")
    .split("\n")
    .map(line)
    .filter(Boolean)
    .join("\n");
}
// Short pieces, cut after a sentence where possible and never inside a word.
function chunks(text, size = 200) {
  const out = [];
  const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });
  let part = "";
  const add = () => {
    if (part) out.push(part);
    part = "";
  };
  for (const { segment } of sentences.segment(text.slice(0, longest))) {
    let rest = segment.replace(/\s+/g, " ").trim();
    if (!rest) continue;
    if (part && part.length + rest.length >= size) add();
    while (rest.length > size) {
      add();
      const space = rest.lastIndexOf(" ", size);
      let at = space > 0 ? space : size;
      // Don't split a character that takes two places.
      if (/[\uD800-\uDBFF]/.test(rest[at - 1])) at--;
      out.push(rest.slice(0, at));
      rest = rest.slice(at).trim();
    }
    part = part ? part + " " + rest : rest;
  }
  add();
  return out;
}
// Some writing tells which language it is. Latin letters don't.
function scriptLanguage(text) {
  const scripts = [
    ["ja", /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
    ["ko", /\p{Script=Hangul}/u],
    ["zh", /\p{Script=Han}/u],
    ["ar", /\p{Script=Arabic}/u],
    ["hi", /\p{Script=Devanagari}/u],
    ["ru", /\p{Script=Cyrillic}/u],
    ["he", /\p{Script=Hebrew}/u],
    ["el", /\p{Script=Greek}/u],
    ["th", /\p{Script=Thai}/u],
  ];
  return scripts.find(([, pattern]) => pattern.test(text))?.[0] ?? "";
}
// A voice has to say that it's on this computer. Without that, it isn't used.
const localVoices = (list) =>
  (list ?? []).filter((voice) => voice.localService === true);
const base = (lang) =>
  String(lang || "")
    .split(/[-_]/)[0]
    .toLowerCase();
// `lang` is the reply's language if it's known, `locale` the computer's.
function pickVoice(voices, chosen, lang, locale) {
  const saved = voices.find((voice) => voice.voiceURI === chosen);
  if (saved && (!lang || base(saved.lang) === base(lang))) return saved;
  const wanted = lang || locale;
  const same = voices.filter((voice) => base(voice.lang) === base(wanted));
  return (
    same.find((voice) => voice.default) ??
    same.find((voice) => voice.lang === wanted) ??
    same[0] ??
    null
  );
}

class Speaker {
  state = "";
  broken = false;
  loaded = false;
  run = 0;
  until = 0;
  constructor({
    synth,
    Utterance,
    changed = () => {},
    now = () => performance.now(),
  }) {
    Object.assign(this, { synth, Utterance, changed, now });
  }
  // Whether the microphone has to be ignored.
  get muted() {
    return !!this.state || this.now() < this.until;
  }
  voices() {
    return localVoices(this.synth?.getVoices());
  }
  // The list can arrive a moment after the window opens.
  load() {
    if (!this.synth) return Promise.resolve();
    if (this.synth.getVoices().length) this.loaded = true;
    if (this.loaded) return Promise.resolve();
    this.loading ??= new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.synth.removeEventListener("voiceschanged", done);
        this.loaded = true;
        this.loading = null;
        resolve();
      };
      const timer = setTimeout(done, 2000);
      this.synth.addEventListener("voiceschanged", done);
    });
    return this.loading;
  }
  say(text, { voice, rate, lang, locale, code } = {}) {
    if (!this.synth || (this.state && text === this.text)) return;
    this.stop();
    const spoken = speakable(text, code);
    const parts = chunks(spoken);
    if (!parts.length) return;
    this.text = text;
    this.broken = false;
    const run = ++this.run;
    this.set("soon");
    this.load().then(() => {
      if (run !== this.run) return;
      const found = pickVoice(
        this.voices(),
        voice,
        scriptLanguage(spoken) || lang,
        locale,
      );
      if (!found) return this.stop();
      this.speak(run, parts, 0, found, rates[rate] ?? 1);
    });
  }
  speak(run, parts, at, voice, rate) {
    try {
      this.utter(run, parts, at, voice, rate);
    } catch {
      this.fail();
    }
  }
  utter(run, parts, at, voice, rate) {
    if (at >= parts.length) return this.stop();
    // Kept on this object, or the engine can forget to report the end.
    const part = (this.part = new this.Utterance(parts[at]));
    Object.assign(part, { voice, rate, lang: voice.lang });
    const current = () => run === this.run && part === this.part;
    part.onstart = () => {
      if (!current()) return;
      // A part takes well under a minute, even a slow one.
      this.expect(60000);
      this.set("speaking");
    };
    part.onend = () => {
      if (current()) this.speak(run, parts, at + 1, voice, rate);
    };
    part.onerror = () => {
      if (current()) this.fail();
    };
    this.expect(5000);
    this.synth.speak(part);
  }
  expect(within) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fail(), within);
  }
  fail() {
    this.broken = true;
    this.stop();
  }
  stop() {
    if (!this.state) return;
    this.run++;
    clearTimeout(this.timer);
    // Only sound that was on its way can still be heard.
    if (this.part) this.until = this.now() + tail;
    this.part = null;
    this.synth.cancel();
    this.set("");
  }
  set(state) {
    if (state === this.state) return;
    this.state = state;
    this.changed();
  }
}
if (typeof module !== "undefined")
  module.exports = {
    Speaker,
    speakable,
    chunks,
    localVoices,
    pickVoice,
    scriptLanguage,
  };
