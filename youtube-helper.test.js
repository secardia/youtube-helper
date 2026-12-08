const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const file = path.join(__dirname, "youtube-helper.user.js");
const source = fs.readFileSync(file, "utf8");
const { isVideoPage, SPEEDS, stepSpeed, isSpeedMenuLabel, speedForChannel, rememberSpeed, createPlayedCounter } = require(file);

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
