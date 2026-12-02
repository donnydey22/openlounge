// Client-only detection for composer IME / Enter behaviour.
// Android must match iOS: Return inserts a newline. Desktop-web stays Enter-to-send.
// Android WebView often reports (any-pointer: fine) (stylus, mouse, or Chromium quirks), which
// would otherwise flip the composer to enterkeyhint="send" and IME_ACTION_SEND.

import { nativePlatform } from "@/lib/native";

export function isAndroidComposer(): boolean {
  if (typeof window === "undefined") return false;
  if (nativePlatform() === "android") return true;
  return /Android/i.test(navigator.userAgent || "");
}

export function pointerIsCoarse(): boolean {
  return typeof window !== "undefined"
    && !!window.matchMedia?.("(pointer: coarse)").matches
    && !window.matchMedia?.("(any-pointer: fine)").matches;
}

export function detectComposerReturnKey(): boolean {
  return isAndroidComposer() || pointerIsCoarse();
}
