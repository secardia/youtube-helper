const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const file = path.join(__dirname, "youtube-helper.user.js");
const source = fs.readFileSync(file, "utf8");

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
