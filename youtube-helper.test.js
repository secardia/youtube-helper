const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const file = path.join(__dirname, "youtube-helper.user.js");
const source = fs.readFileSync(file, "utf8");
const { isVideoPage, isWatchLaterPage, SPEEDS, stepSpeed, isSpeedMenuLabel, speedForChannel, rememberSpeed, createPlayedCounter, watchedEnough, downloadCommand, createRemovalQueue, originalLanguage, isEnglish, shortcutAction, frameRate } = require(file);

const RAW_URL =
  "https://raw.githubusercontent.com/secardia/youtube-helper/main/youtube-helper.user.js";

function parseHeader(text) {
  const block = text.match(/\/\/ ==UserScript==\n([\s\S]*?)\n\/\/ ==\/UserScript==/);
  assert.ok(block, "metadata block missing");
  const meta = {};
  for (const line of block[1].split("\n")) {
    const m = line.match(/^\/\/ @(\S+)\s+(.*)$/);
    assert.ok(m, `bad metadata line: ${line}`);
    (meta[m[1]] ||= []).push(m[2].trim());
  }
  return meta;
}

test("header is a Tampermonkey metadata block", () => {
  assert.ok(source.startsWith("// ==UserScript=="));
  const meta = parseHeader(source);
  assert.deepEqual(meta.name, ["YouTube helper"]);
  assert.match(meta.version[0], /^\d+\.\d+\.\d+$/);
  assert.deepEqual(meta.match, ["https://www.youtube.com/*"]);
  assert.deepEqual(meta["run-at"], ["document-start"]);
  assert.deepEqual(meta.updateURL, [RAW_URL]);
  assert.deepEqual(meta.downloadURL, [RAW_URL]);
});

test("header grants cover the privileged APIs the code uses", () => {
  const grants = parseHeader(source).grant;
  assert.ok(grants && grants.length > 0, "no @grant");
  if (grants.includes("none")) {
    assert.deepEqual(grants, ["none"]);
  }
  const code = source.replace(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/, "");
  const used = new Set(code.match(/\bGM_\w+|\bGM\.\w+|\bunsafeWindow\b/g) || []);
  for (const api of used) {
    assert.ok(grants.includes(api), `${api} used but not granted`);
  }
});

test("a watch page is a video page, a Short's page is not", () => {
  assert.equal(isVideoPage("/watch"), true);
  assert.equal(isVideoPage("/shorts/abcdefghijk"), false);
  assert.equal(isVideoPage("/"), false);
  assert.equal(isVideoPage("/feed/subscriptions"), false);
});

const CHANNEL = "UCabcdefghijklmnopqrstuv";
const OTHER = "UC0123456789_-ABCDEFGHIJ";

function memoryStore() {
  const map = new Map();
  return { get: (k) => map.get(k), set: (k, v) => map.set(k, v), map };
}

test("isWatchLaterPage is the Watch Later playlist only", () => {
  assert.equal(isWatchLaterPage("/playlist", "?list=WL"), true);
  assert.equal(isWatchLaterPage("/playlist/", "?list=WL&foo=1"), true);
  assert.equal(isWatchLaterPage("/playlist", "?list=PL123"), false);
  assert.equal(isWatchLaterPage("/playlist", ""), false);
  assert.equal(isWatchLaterPage("/watch", "?list=WL"), false);
});

test("speed list", () => {
  assert.deepEqual(SPEEDS, [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 5, 16]);
});

test("stepSpeed moves to the neighbouring speed and stops at both ends", () => {
  assert.equal(stepSpeed(1, 1), 1.25);
  assert.equal(stepSpeed(1, -1), 0.75);
  assert.equal(stepSpeed(2, 1), 2.5);
  assert.equal(stepSpeed(5, 1), 16);
  assert.equal(stepSpeed(16, 1), 16);
  assert.equal(stepSpeed(0.1, -1), 0.1);
  assert.equal(stepSpeed(0.25, -1), 0.1);
  assert.equal(stepSpeed(1.1, 1), 1.25);
  assert.equal(stepSpeed(1.1, -1), 1);
  assert.equal(stepSpeed(20, 1), 16);
  assert.equal(stepSpeed(20, -1), 16);
  assert.equal(stepSpeed(0.05, -1), 0.1);
  assert.equal(stepSpeed(0.05, 1), 0.1);
});

test("isSpeedMenuLabel matches only the playback speed entry", () => {
  assert.equal(isSpeedMenuLabel("Playback speed"), true);
  assert.equal(isSpeedMenuLabel(" Vitesse de lecture "), true);
  assert.equal(isSpeedMenuLabel("Quality"), false);
  assert.equal(isSpeedMenuLabel("Subtitles/CC"), false);
});

test("a channel starts at x1 until a speed is remembered", () => {
  const store = memoryStore();
  assert.equal(speedForChannel(store, CHANNEL), 1);
  rememberSpeed(store, CHANNEL, 1.5);
  assert.equal(speedForChannel(store, CHANNEL), 1.5);
  assert.equal(speedForChannel(store, OTHER), 1);
});

test("speeds are keyed by channel id and validated", () => {
  const store = memoryStore();
  rememberSpeed(store, CHANNEL, 2);
  assert.equal(store.map.size, 1);
  const [[key, value]] = [...store.map];
  const fresh = memoryStore();
  fresh.set(key, value);
  assert.equal(speedForChannel(fresh, CHANNEL), 2);
  assert.equal(speedForChannel(fresh, OTHER), 1);
  assert.throws(() => rememberSpeed(store, "Some Channel Name", 2));
  assert.throws(() => rememberSpeed(store, CHANNEL, 4));
  rememberSpeed(store, CHANNEL, 16);
  assert.equal(speedForChannel(store, CHANNEL), 16);
  assert.throws(() => speedForChannel(store, undefined));
});

test("played counter reports 30 s of actual playback once", () => {
  const counter = createPlayedCounter(30);
  let reached = 0;
  for (let t = 0; t <= 40; t += 0.5) if (counter.tick(t, true)) reached++;
  assert.equal(reached, 1);
});

test("played counter ignores pauses", () => {
  const counter = createPlayedCounter(30);
  for (let t = 0; t <= 20; t += 0.5) assert.equal(counter.tick(t, true), false);
  for (let i = 0; i < 100; i++) assert.equal(counter.tick(20, false), false);
  for (let t = 20; t < 29; t += 0.5) assert.equal(counter.tick(t, true), false);
  assert.equal(counter.tick(30.5, true), true);
});

test("played counter ignores seeks forward and back", () => {
  const counter = createPlayedCounter(30);
  for (let t = 0; t <= 10; t += 0.5) counter.tick(t, true);
  assert.equal(counter.tick(500, true), false);
  assert.equal(counter.tick(500.5, true), false);
  for (let t = 501; t <= 515; t += 0.5) assert.equal(counter.tick(t, true), false);
  assert.equal(counter.tick(519, true), false);
  assert.equal(counter.tick(5, true), false);
  assert.equal(counter.tick(5.5, true), false);
  let reached = false;
  for (let t = 519.5; t <= 525; t += 0.5) reached = counter.tick(t, true) || reached;
  assert.equal(reached, true);
});

test("played counter restarts for a new video", () => {
  const counter = createPlayedCounter(30);
  for (let t = 0; t <= 29; t += 0.5) counter.tick(t, true);
  counter.reset();
  assert.equal(counter.tick(0, true), false);
  assert.equal(counter.tick(1, true), false);
  let reached = 0;
  for (let t = 1.5; t <= 35; t += 0.5) if (counter.tick(t, true)) reached++;
  assert.equal(reached, 1);
});

test("a video counts as watched from 90% of its duration", () => {
  assert.equal(watchedEnough(90, 100), true);
  assert.equal(watchedEnough(27, 30), true);
  assert.equal(watchedEnough(100, 100), true);
  assert.equal(watchedEnough(89.9, 100), false);
  assert.equal(watchedEnough(0, 100), false);
});

test("an unknown or zero duration is never watched", () => {
  for (const duration of [0, NaN, Infinity, undefined, -5]) {
    assert.equal(watchedEnough(10, duration), false, String(duration));
  }
});

test("the download command carries every option, built from the id alone", () => {
  assert.equal(
    downloadCommand("dQw4w9WgXcQ"),
    "yt-dlp -f 'bv*[height<=1080]+ba[ext=m4a]/b[height<=1080]' -S 'res,vcodec:h264' --merge-output-format mp4 " +
      "-P ~/Downloads -o '%(title)s [%(id)s].%(ext)s' --no-mtime --embed-metadata --embed-chapters " +
      "--retries infinite --fragment-retries infinite --extractor-retries infinite " +
      "--retry-sleep http:exp=1:30 --retry-sleep fragment:exp=1:30 --retry-sleep extractor:exp=1:30 " +
      "--continue --no-playlist 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'",
  );
});

test("an invalid video id is rejected", () => {
  for (const id of ["", "short", "dQw4w9WgXcQx", "dQw4w9WgXc!", "dQw4w9WgXc'", "a b c d e f g", null, undefined]) {
    assert.throws(() => downloadCommand(id), /invalid video id/, String(id));
  }
  assert.doesNotThrow(() => downloadCommand("-_-_-_-_-_-"));
});

function conflict() {
  return Object.assign(new Error("409"), { status: 409 });
}

test("removal queue keeps one call in flight and batches the removals made meanwhile", async () => {
  const calls = [];
  let release;
  const queue = createRemovalQueue({
    send: (ids) => {
      calls.push(ids);
      return calls.length === 1 ? new Promise((resolve) => (release = resolve)) : Promise.resolve();
    },
    sleep: () => Promise.resolve(),
  });
  const done = [queue.remove("a")];
  done.push(queue.remove("b"), queue.remove("c"), queue.remove("b"));
  assert.deepEqual(calls, [["a"]]);
  release();
  await Promise.all(done);
  assert.deepEqual(calls, [["a"], ["b", "c"]]);
});

test("removal queue retries a 409 with a backoff, then succeeds", async () => {
  const sleeps = [];
  let attempts = 0;
  const queue = createRemovalQueue({
    send: async () => {
      if (++attempts < 3) throw conflict();
    },
    sleep: async (ms) => sleeps.push(ms),
  });
  await queue.remove("a");
  assert.equal(attempts, 3);
  assert.deepEqual(sleeps, [300, 600]);
});

test("removal queue rejects every caller of a batch after the last retry, and keeps working", async () => {
  let fail = true;
  const queue = createRemovalQueue({
    send: async () => {
      if (fail) throw conflict();
    },
    sleep: async () => {},
  });
  const results = await Promise.allSettled([queue.remove("a"), queue.remove("b")]);
  assert.deepEqual(results.map((r) => r.status), ["rejected", "rejected"]);
  fail = false;
  await queue.remove("c");
});

test("removal queue does not retry errors other than 409", async () => {
  let attempts = 0;
  const queue = createRemovalQueue({
    send: async () => {
      attempts++;
      throw new Error("boom");
    },
    sleep: async () => {},
  });
  await assert.rejects(queue.remove("a"), /boom/);
  assert.equal(attempts, 1);
});

function xtags(acont, lang) {
  const field = (key, value) => `\n${String.fromCharCode(key.length + value.length + 4)}\n${String.fromCharCode(key.length)}${key}\x12${String.fromCharCode(value.length)}${value}`;
  return Buffer.from(field("acont", acont) + field("lang", lang), "latin1").toString("base64url");
}

function response({ formats = [], captions = [] }) {
  return {
    streamingData: { adaptiveFormats: formats },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: captions } },
  };
}

test("an English video without dubs takes its language from its single auto transcript", () => {
  const rick = response({
    formats: [{ itag: 140 }],
    captions: [
      { languageCode: "en" },
      { languageCode: "en", kind: "asr" },
      { languageCode: "de-DE" },
    ],
  });
  assert.equal(originalLanguage(rick), "en");
  assert.equal(isEnglish(originalLanguage(rick)), true);
});

test("a French video with an auto-dubbed English track is not English", () => {
  const french = response({
    formats: [
      { audioTrack: { id: "en-US.10", isAutoDubbed: true }, xtags: xtags("dubbed-auto", "en-US") },
      { audioTrack: { id: "fr-FR.4" }, xtags: xtags("original", "fr-FR") },
    ],
    captions: [
      { languageCode: "en", kind: "asr" },
      { languageCode: "fr", kind: "asr" },
    ],
  });
  assert.equal(originalLanguage(french), "fr-FR");
  assert.equal(isEnglish(originalLanguage(french)), false);
});

test("the original audio track decides, even for an English video that has a dub", () => {
  const english = response({
    formats: [
      { audioTrack: { id: "fr-FR.10" }, xtags: xtags("dubbed-auto", "fr-FR") },
      { audioTrack: { id: "en-US.4" }, xtags: xtags("original", "en-US") },
    ],
  });
  assert.equal(originalLanguage(english), "en-US");
  assert.equal(isEnglish("en-US"), true);
});

test("missing or ambiguous data is never taken for English", () => {
  assert.equal(originalLanguage(null), null);
  assert.equal(originalLanguage({}), null);
  assert.equal(originalLanguage(response({})), null);
  const dubsOnly = response({
    formats: [{ audioTrack: { id: "en-US.10" }, xtags: xtags("dubbed-auto", "en-US") }],
    captions: [{ languageCode: "en", kind: "asr" }],
  });
  assert.equal(originalLanguage(dubsOnly), null);
  const twoSpoken = response({ captions: [{ languageCode: "en", kind: "asr" }, { languageCode: "fr", kind: "asr" }] });
  assert.equal(originalLanguage(twoSpoken), null);
  assert.equal(originalLanguage(response({ formats: [{ xtags: "!!!" }] })), null);
  for (const language of [null, undefined, "", "fr-FR", "eng", "fr-en"]) assert.equal(isEnglish(language), false);
});

test("English subtitles are added to the download command only on request", () => {
  const base = downloadCommand("dQw4w9WgXcQ");
  assert.equal(downloadCommand("dQw4w9WgXcQ", { englishSubs: false }), base);
  assert.equal(
    downloadCommand("dQw4w9WgXcQ", { englishSubs: true }),
    base.replace(
      "--continue --no-playlist ",
      "--continue --no-playlist --write-subs --write-auto-subs --sub-langs en --embed-subs " +
        "--compat-options no-keep-subs " +
        "--postprocessor-args 'EmbedSubtitle:-disposition:s:0 default' ",
    ),
  );
});

test("shortcut keys map to frame and speed steps, m included", () => {
  assert.equal(shortcutAction({ key: "," }), "frame-back");
  assert.equal(shortcutAction({ key: ";" }), "frame-forward");
  assert.equal(shortcutAction({ key: "h" }), "speed-down");
  assert.equal(shortcutAction({ key: "m" }), "speed-up");
  assert.equal(shortcutAction({ key: "M" }), "speed-up");
  assert.equal(shortcutAction({ key: "." }), null);
  assert.equal(shortcutAction({ key: "k" }), null);
});

test("shortcuts are ignored with a modifier or while typing", () => {
  assert.equal(shortcutAction({ key: "m", ctrlKey: true }), null);
  assert.equal(shortcutAction({ key: "m", metaKey: true }), null);
  assert.equal(shortcutAction({ key: "m", altKey: true }), null);
  assert.equal(shortcutAction({ key: "m", editable: true }), null);
});

test("frame rate comes from the video format of the playing height", () => {
  const response = {
    streamingData: {
      adaptiveFormats: [
        { mimeType: "video/mp4; codecs=\"avc1\"", height: 1080, fps: 60 },
        { mimeType: "video/mp4; codecs=\"avc1\"", height: 360, fps: 30 },
        { mimeType: "audio/mp4; codecs=\"mp4a\"" },
      ],
    },
  };
  assert.equal(frameRate(response, 1080), 60);
  assert.equal(frameRate(response, 360), 30);
  assert.equal(frameRate(response, 720), null);
  assert.equal(frameRate(response, 0), null);
  assert.equal(frameRate(null, 1080), null);
});
