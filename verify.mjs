#!/usr/bin/env node

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { TextDecoder, TextEncoder } from "node:util";

const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map((match) => match[1]);

assert.equal(scripts.length, 2, "expected separate core and interface scripts");

function createElement(initial = {}) {
  const listeners = new Map();
  return {
    value: "",
    textContent: "",
    dataset: {},
    selectionStart: 0,
    selectionEnd: 0,
    focused: false,
    selected: false,
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    async dispatch(type) {
      const listener = listeners.get(type);
      if (listener) await listener();
    },
    focus() {
      this.focused = true;
    },
    select() {
      this.selected = true;
      this.selectionStart = 0;
      this.selectionEnd = this.value.length;
    },
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
    ...initial
  };
}

const ids = [
  "source",
  "result",
  "message",
  "copy-status",
  "result-type",
  "source-count",
  "encode",
  "decode",
  "copy",
  "clear"
];
const elements = Object.fromEntries(ids.map((id) => [id, createElement()]));
let copiedText = null;
let fallbackCopyAllowed = true;

const context = vm.createContext({
  Array,
  Error,
  String,
  Uint8Array,
  TextEncoder,
  TextDecoder,
  btoa: (binary) => Buffer.from(binary, "latin1").toString("base64"),
  atob: (base64) => Buffer.from(base64, "base64").toString("latin1"),
  navigator: {
    clipboard: {
      async writeText(text) {
        copiedText = text;
      }
    }
  },
  document: {
    getElementById(id) {
      assert.ok(elements[id], `unexpected element lookup: ${id}`);
      return elements[id];
    },
    execCommand(command) {
      assert.equal(command, "copy");
      return fallbackCopyAllowed;
    }
  }
});
context.window = context;
context.globalThis = context;

vm.runInContext(scripts[0], context, { filename: "index.html#base64-core" });
const { encodeText, decodeText } = context.Base64Tool;

const coreCases = [
  ["known ASCII encoding", () => assert.equal(encodeText("Hello"), "SGVsbG8=")],
  ["known ASCII decoding", () => assert.equal(decodeText("SGVsbG8="), "Hello")],
  ["Unicode round-trip", () => {
    const text = "مرحباً بالعالم 👋🏽";
    assert.equal(decodeText(encodeText(text)), text);
  }],
  ["leading BOM round-trip", () => {
    const text = "\uFEFFHello";
    assert.equal(decodeText(encodeText(text)), text);
  }],
  ["ASCII whitespace normalization", () => assert.equal(decodeText("SGVs\r\n bG8=\t"), "Hello")],
  ["empty decode guidance", () => assert.throws(() => decodeText(" \n\t"), /Enter Base64/)],
  ["invalid alphabet rejection", () => assert.throws(() => decodeText("%%%="), /valid padded Base64/)],
  ["URL-safe alphabet rejection", () => assert.throws(() => decodeText("SGVsbG8_"), /URL-safe/)],
  ["missing padding rejection", () => assert.throws(() => decodeText("Zg"), /valid padded Base64/)],
  ["misplaced padding rejection", () => assert.throws(() => decodeText("Z=g="), /valid padded Base64/)],
  ["non-canonical trailing bits rejection", () => assert.throws(() => decodeText("Zh=="), /not canonical/)],
  ["invalid UTF-8 rejection", () => assert.throws(() => decodeText("/w=="), /not valid UTF-8/)]
];

for (const [, test] of coreCases) test();

vm.runInContext(scripts[1], context, { filename: "index.html#interface" });

elements.source.value = "Hello";
await elements.source.dispatch("input");
await elements.encode.dispatch("click");
assert.equal(elements.result.value, "SGVsbG8=", "Encode button should populate the result");
assert.equal(elements.message.dataset.kind, "success", "Encode should announce success");

elements.source.value = "SGVsbG8=";
await elements.source.dispatch("input");
await elements.decode.dispatch("click");
assert.equal(elements.result.value, "Hello", "Decode button should populate the result");

await elements.copy.dispatch("click");
assert.equal(copiedText, "Hello", "Copy should write the current result");
assert.match(elements["copy-status"].textContent, /Copied/, "Copy should announce success");

context.navigator.clipboard.writeText = async () => {
  throw new Error("blocked");
};
fallbackCopyAllowed = false;
await elements.copy.dispatch("click");
assert.match(elements["copy-status"].textContent, /blocked/, "Clipboard failure should provide manual guidance");
assert.equal(elements["copy-status"].dataset.kind, "error", "Clipboard failure should be announced as an error");

await elements.clear.dispatch("click");
assert.equal(elements.source.value, "", "Clear should reset input");
assert.equal(elements.result.value, "", "Clear should reset output");
assert.equal(elements.message.textContent, "", "Clear should reset conversion feedback");
assert.equal(elements["copy-status"].textContent, "", "Clear should reset copy feedback");

elements.source.value = "x".repeat(1024 * 1024);
await elements.source.dispatch("input");
await elements.encode.dispatch("click");
assert.equal(elements.result.value, "", "Large input should not convert on the first click");
assert.equal(elements.message.dataset.kind, "warning", "Large input should show a warning");
assert.match(elements.encode.textContent, /Convert anyway/, "Large input should require explicit confirmation");

const requiredMarkup = [
  [/<main\b/, "semantic main landmark"],
  [/<label for="source">/, "input label"],
  [/<label for="result">/, "result label"],
  [/role="alert" aria-live="assertive"/, "assertive conversion announcements"],
  [/role="status" aria-live="polite"/, "polite clipboard announcements"],
  [/@media \(max-width:/, "responsive layout"],
  [/@media \(prefers-reduced-motion: reduce\)/, "reduced-motion support"],
  [/:focus-visible/, "visible keyboard focus"],
  [/1024 \* 1024/, "1 MiB warning threshold"],
  [/navigator\.clipboard/, "Clipboard API"],
  [/document\.execCommand\("copy"\)/, "local-file clipboard fallback"]
];

for (const [pattern, description] of requiredMarkup) {
  assert.match(html, pattern, `missing ${description}`);
}

assert.doesNotMatch(
  html,
  /<(?:script|link|img|iframe|audio|video|source|object|embed)\b[^>]*(?:src|href|data)=/i,
  "external runtime asset found"
);
assert.doesNotMatch(html, /@import\b|url\s*\(/i, "external CSS resource found");
assert.doesNotMatch(
  html,
  /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB)\s*(?:\.|\()/,
  "network or durable-storage API found"
);
assert.doesNotMatch(html, /\beval\s*\(/, "eval must not be used");

console.log(`PASS ${coreCases.length} core conversion cases`);
console.log("PASS interface encode, decode, copy, blocked-copy, clear, and large-input states");
console.log("PASS accessibility, responsive, reduced-motion, privacy, and self-contained checks");
