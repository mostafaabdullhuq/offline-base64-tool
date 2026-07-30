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
    disabled: false,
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
  "paste",
  "copy",
  "clear"
];
const elements = Object.fromEntries(ids.map((id) => [id, createElement()]));
let copiedText = null;
let clipboardText = "";
let clipboardReadError = null;
let clipboardReadCount = 0;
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
      async readText() {
        clipboardReadCount += 1;
        if (clipboardReadError) throw clipboardReadError;
        return clipboardText;
      },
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
const { encodeText, decodeText, classifyForAutoConvert } = context.Base64Tool;

const coreCases = [
  ["known ASCII encoding", () => assert.equal(encodeText("Hello"), "SGVsbG8=")],
  ["known ASCII decoding", () => assert.equal(decodeText("SGVsbG8="), "Hello")],
  ["ordinary text classification", () => assert.equal(classifyForAutoConvert("Hello"), "encode")],
  ["canonical UTF-8 Base64 classification", () => assert.equal(classifyForAutoConvert("SGVsbG8="), "decode")],
  ["invalid UTF-8 Base64 classification", () => assert.equal(classifyForAutoConvert("/w=="), "encode")],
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

clipboardText = "Hello";
elements.source.value = "old source";
elements.result.value = "old result";
await elements.paste.dispatch("click");
assert.equal(elements.source.value, "Hello", "Paste should replace the source");
assert.equal(elements.result.value, "SGVsbG8=", "Ordinary pasted text should be encoded");
assert.equal(elements.message.textContent, "Encoded pasted text", "Paste encode should announce its choice");
assert.equal(elements["source-count"].textContent, "5 characters", "Paste should update the source count");
assert.equal(elements.paste.disabled, false, "Paste should be re-enabled after reading");

clipboardText = "SGVsbG8=";
await elements.paste.dispatch("click");
assert.equal(elements.source.value, "SGVsbG8=", "A second paste should replace, not append");
assert.equal(elements.result.value, "Hello", "Canonical UTF-8 Base64 should be decoded");
assert.equal(elements.message.textContent, "Decoded pasted Base64", "Paste decode should announce its choice");

await elements.encode.dispatch("click");
assert.equal(elements.result.value, "U0dWc2JHOD0=", "Manual conversion should override the automatic choice");
assert.equal(elements.message.textContent, "Encoded locally.", "Manual override should retain parent feedback");

const preservedSource = elements.source.value;
const preservedResult = elements.result.value;
clipboardReadError = new Error("denied");
await elements.paste.dispatch("click");
assert.equal(elements.source.value, preservedSource, "Denied clipboard read should preserve the source");
assert.equal(elements.result.value, preservedResult, "Denied clipboard read should preserve the result");
assert.match(elements.message.textContent, /Paste manually/, "Denied clipboard read should give manual-paste guidance");
assert.equal(elements.message.dataset.kind, "error", "Denied clipboard read should announce an error");
clipboardReadError = null;

clipboardText = " \n\t";
await elements.paste.dispatch("click");
assert.equal(elements.source.value, preservedSource, "Empty clipboard should preserve the source");
assert.equal(elements.result.value, preservedResult, "Empty clipboard should preserve the result");
assert.match(elements.message.textContent, /clipboard is empty/i, "Empty clipboard should explain the error");

const readText = context.navigator.clipboard.readText;
context.navigator.clipboard.readText = undefined;
await elements.paste.dispatch("click");
assert.equal(elements.source.value, preservedSource, "Missing Clipboard API should preserve the source");
assert.equal(elements.result.value, preservedResult, "Missing Clipboard API should preserve the result");
assert.match(elements.message.textContent, /unavailable/, "Missing Clipboard API should give manual-paste guidance");
context.navigator.clipboard.readText = readText;

let releaseClipboardRead;
context.navigator.clipboard.readText = () => {
  clipboardReadCount += 1;
  return new Promise((resolve) => {
    releaseClipboardRead = resolve;
  });
};
const readsBeforePendingTest = clipboardReadCount;
const pendingPaste = elements.paste.dispatch("click");
await Promise.resolve();
await elements.paste.dispatch("click");
assert.equal(clipboardReadCount, readsBeforePendingTest + 1, "Pending paste should ignore repeated activation");
releaseClipboardRead("pending text");
await pendingPaste;
assert.equal(elements.result.value, encodeText("pending text"), "The first pending paste should complete normally");

const stalePaste = elements.paste.dispatch("click");
await Promise.resolve();
await elements.clear.dispatch("click");
releaseClipboardRead("stale clipboard text");
await stalePaste;
assert.equal(elements.source.value, "", "Clear should invalidate an in-flight clipboard read");
assert.equal(elements.result.value, "", "A stale clipboard read should not restore a cleared result");
assert.equal(elements.message.textContent, "", "A stale clipboard read should not overwrite newer feedback");
context.navigator.clipboard.readText = readText;

const originalClassifier = context.Base64Tool.classifyForAutoConvert;
let classificationCount = 0;
context.Base64Tool.classifyForAutoConvert = (text) => {
  classificationCount += 1;
  return originalClassifier(text);
};
clipboardText = "x".repeat(1024 * 1024);
const resultBeforeLargePaste = elements.result.value;
const readsBeforeLargePaste = clipboardReadCount;
await elements.paste.dispatch("click");
assert.equal(elements.source.value, clipboardText, "Large paste should still replace the source");
assert.equal(elements.result.value, resultBeforeLargePaste, "Large paste should pause before conversion");
assert.equal(elements.message.dataset.kind, "warning", "Large paste should show the parent warning");
assert.match(elements.paste.textContent, /Convert anyway/, "Large paste should require explicit confirmation");
assert.equal(classificationCount, 0, "Large paste should pause before classification work");
await elements.paste.dispatch("click");
assert.equal(clipboardReadCount, readsBeforeLargePaste + 1, "Large-paste confirmation should not read the clipboard again");
assert.equal(classificationCount, 1, "Large paste should classify only after confirmation");
assert.equal(elements.result.value, encodeText(clipboardText), "Large paste should convert after confirmation");
assert.equal(elements.message.textContent, "Encoded pasted text", "Confirmed large paste should retain paste feedback");
context.Base64Tool.classifyForAutoConvert = originalClassifier;

elements.source.value = "typed without converting";
await elements.source.dispatch("input");
assert.equal(
  elements.result.value,
  encodeText(clipboardText),
  "Typing or an operating-system paste event should not auto-convert"
);

elements.source.value = "SGVsbG8=";
await elements.source.dispatch("input");
await elements.decode.dispatch("click");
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
  [/id="paste"[^>]*>Paste from clipboard</, "labeled Paste control"],
  [/navigator\.clipboard\.readText/, "Clipboard read API"],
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
console.log("PASS interface paste, replace, classify, pending, denied, empty, unavailable, and large-input states");
console.log("PASS parent interface encode, decode, copy, blocked-copy, clear, manual override, and large-input states");
console.log("PASS accessibility, responsive, reduced-motion, privacy, and self-contained checks");
