import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { copyText, shareLink } from "../../src/lib/native";

const URL = "https://openlounge.app/call/room_1";
const TEXT = "Join my Open Lounge call";

function globals(t: import("node:test").TestContext, nativeBridge: unknown, browser: { share?: () => Promise<void>; writeText?: (text: string) => Promise<void> }) {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "window", { configurable: true, value: nativeBridge ? { OpenLoungeNative: nativeBridge } : {} });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    share: browser.share,
    clipboard: { writeText: browser.writeText ?? (async () => { throw new Error("clipboard unavailable"); }) },
  } });
  t.after(() => {
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else delete (globalThis as any).window;
    if (oldNavigator) Object.defineProperty(globalThis, "navigator", oldNavigator); else delete (globalThis as any).navigator;
  });
}

test("bottom Create Link performs one resolve-only request, copies, shares, and never joins or rings", () => {
  const thread = readFileSync("src/components/chat/DmThread.tsx", "utf8");
  const flow = thread.slice(thread.indexOf("const createCallLink"), thread.indexOf("const openCallBubble"));
  assert.equal(flow.match(/request<[^>]+>\("call:link"/g)?.length, 1);
  assert.match(flow, /"call:link", \{ peerId: peer\.id, join: false \}/);
  assert.match(flow, /await copyNativeText\(r\.url\);[\s\S]*toast\("Link copied"\);[\s\S]*await shareLink\("Join my Open Lounge call", r\.url\)/);
  assert.doesNotMatch(flow, /call:join|call:start|openPairRoom|joinCreatedLink/);
  assert.match(flow, /toast\("Couldn't create the link\. Try again\."\)/);
});

test("native bridge copies the URL and opens the OS share sheet once", async (t) => {
  const copied: string[] = []; const shared: [string, string][] = []; let browserWrites = 0;
  globals(t, { copy: (text: string) => copied.push(text), share: (text: string, url: string) => shared.push([text, url]) }, {
    writeText: async () => { browserWrites++; },
  });
  assert.equal(await copyText(URL), true);
  assert.equal(await shareLink(TEXT, URL), "native");
  assert.deepEqual(copied, [URL]); assert.deepEqual(shared, [[TEXT, URL]]); assert.equal(browserWrites, 0);
});

test("without a native bridge the browser share sheet is used after clipboard copy", async (t) => {
  const copied: string[] = []; const shared: { text: string; url: string }[] = [];
  globals(t, null, { writeText: async (text) => { copied.push(text); }, share: async () => {} });
  // Capture the arguments without changing the production helper's API.
  (globalThis.navigator as any).share = async (data: { text: string; url: string }) => { shared.push(data); };
  assert.equal(await copyText(URL), true);
  assert.equal(await shareLink(TEXT, URL), "web");
  assert.deepEqual(copied, [URL]); assert.deepEqual(shared, [{ text: TEXT, url: URL }]);
});

test("without either share sheet both copy paths still write and resolve as copied", async (t) => {
  const copied: string[] = [];
  globals(t, null, { writeText: async (text) => { copied.push(text); } });
  assert.equal(await copyText(URL), true);
  assert.equal(await shareLink(TEXT, URL), "copied");
  assert.deepEqual(copied, [URL, `${TEXT} ${URL}`]);
});
