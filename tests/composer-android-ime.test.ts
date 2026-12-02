// t6371u / t6373u: Android chat composers show a Return key and insert a newline; Send is the send/mic button only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("ChatComposer and AttachSheet: Android/phone Return = newline, enterkeyhint enter, cap sentences", () => {
  const composer = readFileSync("src/components/chat/ChatComposer.tsx", "utf8");
  assert.match(composer, /detectComposerReturnKey/);
  assert.match(composer, /enterKeyHint=\{returnKey \? "enter" : "send"\}/);
  assert.match(composer, /autoCapitalize="sentences"/);
  assert.match(composer, /enterSends\(\{ coarse: returnKey, android: returnKey/);
  const attach = readFileSync("src/components/media/AttachSheet.tsx", "utf8");
  assert.match(attach, /detectComposerReturnKey/);
  assert.match(attach, /enterKeyHint=\{returnKey \? "enter" : "send"\}/);
  assert.match(attach, /autoCapitalize="sentences"/);
  assert.doesNotMatch(attach, /e\.key === "Enter" && !e\.shiftKey[^\n]*\n[^\n]*send\(\)/);
  const platform = readFileSync("src/lib/composer/platform.ts", "utf8");
  assert.match(platform, /nativePlatform\(\) === "android"/);
  assert.match(platform, /\/Android\/i/);
});
