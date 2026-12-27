import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import {
  buildBookedMessage,
  buildResizeMessage,
  normaliseParentOrigin,
  parseEmbedMessage,
} from "../src/lib/embed/protocol";

const APP = "https://app.example.com";

// Shared cases: both the TS protocol and public/embed.js must agree.
const cases: Array<{ name: string; data: unknown; origin: string; ok: boolean }> = [
  { name: "valid resize", data: { source: "meetflow-scedular", type: "resize", height: 640 }, origin: APP, ok: true },
  { name: "valid booked", data: { source: "meetflow-scedular", type: "booked", bookingId: "ck123_abc" }, origin: APP, ok: true },
  { name: "wrong origin", data: { source: "meetflow-scedular", type: "resize", height: 640 }, origin: "https://evil.example", ok: false },
  { name: "lookalike origin", data: { source: "meetflow-scedular", type: "resize", height: 640 }, origin: "https://app.example.com.evil.example", ok: false },
  { name: "empty origin", data: { source: "meetflow-scedular", type: "resize", height: 640 }, origin: "", ok: false },
  { name: "wrong source", data: { source: "other", type: "resize", height: 640 }, origin: APP, ok: false },
  { name: "unknown type", data: { source: "meetflow-scedular", type: "navigate", url: "https://x" }, origin: APP, ok: false },
  { name: "string height", data: { source: "meetflow-scedular", type: "resize", height: "640" }, origin: APP, ok: false },
  { name: "huge height", data: { source: "meetflow-scedular", type: "resize", height: 1e9 }, origin: APP, ok: false },
  { name: "negative height", data: { source: "meetflow-scedular", type: "resize", height: -5 }, origin: APP, ok: false },
  { name: "NaN height", data: { source: "meetflow-scedular", type: "resize", height: Number.NaN }, origin: APP, ok: false },
  { name: "extra key", data: { source: "meetflow-scedular", type: "resize", height: 640, email: "a@b.c" }, origin: APP, ok: false },
  { name: "booked with personal data", data: { source: "meetflow-scedular", type: "booked", bookingId: "x", name: "A" }, origin: APP, ok: false },
  { name: "bad booking id", data: { source: "meetflow-scedular", type: "booked", bookingId: "<img>" }, origin: APP, ok: false },
  { name: "string payload", data: "resize:640", origin: APP, ok: false },
  { name: "null payload", data: null, origin: APP, ok: false },
  { name: "array payload", data: ["meetflow-scedular"], origin: APP, ok: false },
];

test("TS protocol: builders produce messages the parser accepts", () => {
  assert.deepEqual(parseEmbedMessage(buildResizeMessage(512.2), APP, APP), {
    source: "meetflow-scedular",
    type: "resize",
    height: 513,
  });
  assert.deepEqual(parseEmbedMessage(buildBookedMessage("abc"), APP, APP)?.type, "booked");
  const capped = buildResizeMessage(99_999);
  assert.equal(capped.type === "resize" ? capped.height : null, 10_000);
});

test("TS protocol: wrong origin and wrong shape are ignored", () => {
  for (const c of cases) {
    assert.equal(parseEmbedMessage(c.data, c.origin, APP) !== null, c.ok, c.name);
  }
});

test("parent origin from ?parent= is normalised or rejected", () => {
  assert.equal(normaliseParentOrigin("https://client.example"), "https://client.example");
  assert.equal(normaliseParentOrigin("http://localhost:8080"), "http://localhost:8080");
  assert.equal(normaliseParentOrigin("https://client.example/"), "https://client.example");
  assert.equal(normaliseParentOrigin("https://client.example/path"), null);
  assert.equal(normaliseParentOrigin("javascript:alert(1)"), null);
  assert.equal(normaliseParentOrigin("*"), null);
  assert.equal(normaliseParentOrigin(""), null);
  assert.equal(normaliseParentOrigin(null), null);
});

// ---- public/embed.js run inside a minimal fake browser --------------------

interface FakeEl {
  tag: string;
  attrs: Record<string, string>;
  style: Record<string, string>;
  children: FakeEl[];
  textContent: string;
  contentWindow?: object;
  parentNode: FakeEl | null;
  listeners: Record<string, Array<(e: unknown) => void>>;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  appendChild(c: FakeEl): FakeEl;
  removeChild(c: FakeEl): FakeEl;
  insertBefore(c: FakeEl, ref: unknown): FakeEl;
  addEventListener(t: string, fn: (e: unknown) => void): void;
}

function el(tag: string): FakeEl {
  const node: FakeEl = {
    tag,
    attrs: {},
    style: {},
    children: [],
    textContent: "",
    parentNode: null,
    listeners: {},
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    },
    getAttribute(k) {
      return k in this.attrs ? this.attrs[k] : null;
    },
    appendChild(c) {
      c.parentNode = this;
      this.children.push(c);
      return c;
    },
    removeChild(c) {
      this.children = this.children.filter((x) => x !== c);
      c.parentNode = null;
      return c;
    },
    insertBefore(c) {
      return this.appendChild(c);
    },
    addEventListener(t, fn) {
      (this.listeners[t] ??= []).push(fn);
    },
  };
  if (tag === "iframe") node.contentWindow = { frame: true };
  return node;
}

function runEmbed(dataset: Record<string, string>) {
  const host = el("div");
  const body = el("body");
  const created: FakeEl[] = [];
  const windowListeners: Record<string, Array<(e: unknown) => void>> = {};
  const dispatched: unknown[] = [];
  const script = { src: `${APP}/embed.js`, dataset, parentNode: host, nextSibling: null };
  const document = {
    currentScript: script,
    body,
    activeElement: null,
    createElement(tag: string) {
      const node = el(tag);
      created.push(node);
      return node;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  class CustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init: { detail: unknown }) {
      this.type = type;
      this.detail = init.detail;
    }
  }
  const window = {
    location: { origin: "https://client.example" },
    addEventListener(t: string, fn: (e: unknown) => void) {
      (windowListeners[t] ??= []).push(fn);
    },
    dispatchEvent(e: unknown) {
      dispatched.push(e);
    },
    console: { error() {} },
  };
  const code = readFileSync(join(process.cwd(), "public", "embed.js"), "utf8");
  vm.runInNewContext(code, { window, document, CustomEvent, URL, console: { error() {} } });
  const send = (data: unknown, origin: string, source: unknown) =>
    (windowListeners.message ?? []).forEach((fn) => fn({ data, origin, source }));
  return { host, body, created, send, dispatched };
}

test("embed.js inline: builds the iframe URL with embed=1 and the parent origin", () => {
  const { created } = runEmbed({ workspace: "meetflow-demo", event: "discovery-call" });
  const iframe = created.find((n) => n.tag === "iframe");
  assert.ok(iframe);
  assert.equal(
    iframe.attrs.src,
    `${APP}/book/meetflow-demo/discovery-call?embed=1&parent=${encodeURIComponent("https://client.example")}`,
  );
});

test("embed.js inline: resizes only for valid messages from its own iframe", () => {
  const { created, send, dispatched } = runEmbed({ workspace: "meetflow-demo", event: "discovery-call" });
  const iframe = created.find((n) => n.tag === "iframe")!;
  const start = iframe.style.height;

  for (const c of cases.filter((x) => !x.ok)) {
    send(c.data, c.origin, iframe.contentWindow);
    assert.equal(iframe.style.height, start, `embed.js accepted: ${c.name}`);
  }
  // Valid message from a different window is ignored too.
  send({ source: "meetflow-scedular", type: "resize", height: 900 }, APP, { other: true });
  assert.equal(iframe.style.height, start);

  send({ source: "meetflow-scedular", type: "resize", height: 900 }, APP, iframe.contentWindow);
  assert.equal(iframe.style.height, "900px");

  send({ source: "meetflow-scedular", type: "booked", bookingId: "ck_1" }, APP, iframe.contentWindow);
  assert.equal(dispatched.length, 1);
  // The detail object comes from the vm realm, so compare its JSON form.
  assert.equal(JSON.stringify((dispatched[0] as { detail: unknown }).detail), JSON.stringify({ bookingId: "ck_1" }));
});

test("embed.js refuses invalid slugs and renders a popup button in popup mode", () => {
  const bad = runEmbed({ workspace: "Bad Slug!", event: "discovery-call" });
  assert.equal(bad.created.length, 0);

  const popup = runEmbed({ workspace: "meetflow-demo", event: "discovery-call", mode: "popup", buttonText: "Book now" });
  const button = popup.created.find((n) => n.tag === "button");
  assert.ok(button);
  assert.equal(button.textContent, "Book now");
  assert.equal(popup.created.some((n) => n.tag === "iframe"), false);
  button.listeners.click?.[0]?.({});
  assert.ok(popup.created.some((n) => n.tag === "iframe"), "clicking opens the iframe");
});
