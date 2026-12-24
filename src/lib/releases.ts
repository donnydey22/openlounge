// ONE source for the native builds offered on /download: the page labels AND the iOS install manifest
// (/downloads/openlounge-ios.plist route) both read this, so a version label can never drift from the file.
/** Android69: signed 0.3.52 (versionCode 69) from ol-phase3-impl 7154964 = 68 + Phase 3 + incoming-call banner + fix2 overlay suppression. Unit tests 108 pass. Physical-device calls not yet run. */
/** Android75: signed 0.3.58 (versionCode 75) from chk-android ol-round7-android75 7d5a2a9 (t6371u: chat composer IME is a Return key — IME_ACTION_NONE + multiline + capSentences — not Send; web ChatComposer/AttachSheet enterkeyhint enter on Android). Unit tests 149/0; physical-device IME not yet run. */
/** (was current) Android74: signed 0.3.57 (versionCode 74) from chk-android ol-round7-android74 2631cac (round 7, Donny t6357u: own-leg rejoin in a call link room reads 'Reconnecting… · m:ss', timer keeps running; 'disconnected · waiting' / 'left · waiting' unchanged). Unit tests 145/0; physical-device calls not yet run. */
/** (was current) Android73: signed 0.3.56 (versionCode 73) from chk-android ol-round6-android73 60df735 (round 6: marimba caller ringback as the only ringback, verified page watchdog; join chime in posted rooms; ToneGenerator + call:outgoing ringback deleted; t6349u PiP minimize + instant End; t6350u peer left / dropped waiting state). Unit tests 142/0; physical-device calls not yet run. */
/** (was current) Android72: signed 0.3.55 (versionCode 72) from chk-android ol-round6-middle-link 9c29826 (no minimize chevron / green in-call bar; middle ➕ posts a link only via the page). Unit tests 133/0; physical-device calls not yet run. */
/** (was current) Android71: signed 0.3.54 (versionCode 71) from chk-android ol-round6-caller-banner 906cfb9 (caller banner on header video, no "Connecting" text anywhere, native ringback while ringing, banner holds for first remote frame). Unit tests 134/0; physical-device calls not yet run. */
/** (was current) Android70: signed 0.3.53 (versionCode 70) from chk-android ol-round4 136d0a7 (round 6: Connecting screen removed, in-room UI on every call path). Unit tests 126/126; physical-device calls not yet run. */
/** Android76: signed 0.3.59 (versionCode 76) from openlounge-android cos120-android f0c1773 (ignore server media-lost while peer is marked left in a link room; no engine stop, no reset-leg; unit tests 197/0; physical-device call not yet run). */
export const ANDROID_RELEASE = {
  version: "0.3.59",
  build: 76,
  file: "/downloads/openlounge-0.3.59-76.apk",
  size: "42.6 MB",
  sha256: "9f2c2aa8edf2452734001a3c1f975f1ea16e7dfeff91d207675501309d3c7d9f",
  qualifier: "test",
} as const;
/** Previous Android build offered on /download: 0.3.57 (74) test. Kept as an unlinked rollback file (stays in public/downloads and direct-hosted; restore = swap these two objects).
 *  73, 72, 71, 70, 69, 68, 67, 66, 65, 64, 63, 62, 61, 60, 59, 58 test-logs, 57, 55, 54 call-integration, 54 call-log (openlounge-0.3.37-54.apk), 53 (0.3.36) and 52 (0.3.35) also stay in public/downloads and direct-hosted. */
export const ANDROID_FALLBACK = {
  version: "0.3.58",
  build: 75,
  file: "/downloads/openlounge-0.3.58-75.apk",
  size: "42.6 MB",
  sha256: "8d911974dc8fedd8d44ea3a702c631839333f08f7354094f5ea7a54adc62ac24",
} as const;
export const ANDROID_SIGNER_SHA256 = "62e043661294c5e6c449f01c1cac09b5feadd916e4993dd4bc391af32a04be05";

/** ARCHIVED 2026-11-02: b88 removed from /download (no iOS fallback). Asset kept on downloads-v1. Not linked anywhere. */
export const IOS_ARCHIVED_B88 = {
  version: "0.3.19",
  build: 88,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b88.ipa",
  size: "14.0 MB",
  sha256: "397ba9f02b5ae11f236a00bcf1b7ffc72c815cac8b73b440b88d6db78a3ae596",
} as const;
/** ARCHIVED: b85, asset kept on downloads-v1, not linked. */
export const IOS_ARCHIVED_B85 = {
  version: "0.3.19",
  build: 85,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b85.ipa",
  size: "14.0 MB",
  sha256: "9dc2c109f105ed3a4cc691bbcba609f4b791f6fa14231a380f3eddba905bd2a7",
} as const;

/** ARCHIVED 2026-11-04: b91, asset kept on downloads-v1, not linked. Rollback = set IOS_RELEASE back to these values. */
export const IOS_ARCHIVED_B91 = {
  version: "0.3.19",
  build: 91,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b91.ipa",
  size: "10.3 MB",
  sha256: "43b6485fc37801f33ae6dd9c83061c660746e10646a2c6810a6362f78c3d8cef",
} as const;

/** iOS b94 deletions (pj-openlounge-ios 619c92e); EAS remote counter assigned CFBundleVersion 95. */
/** ARCHIVED 2026-11-04: b95, asset kept on downloads-v1, not linked. Rollback = set IOS_RELEASE back to these values. */
export const IOS_ARCHIVED_B95 = {
  version: "0.3.19",
  build: 95,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b95.ipa",
  size: "9.9 MB",
  sha256: "da1a313159f5b6a16785c0bb0c5b832e24aa0f44b02f3791531994785cb163c2",
} as const;
/** ARCHIVED 2026-11-04: b98, asset kept on downloads-v1, not linked. Rollback = set IOS_RELEASE back to these values. */
export const IOS_ARCHIVED_B98 = {
  version: "0.3.19",
  build: 98,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b98.ipa",
  size: "10.4 MB",
  sha256: "6e6c2713f9ef49232913dae4ae63a76836a1c86fecede6650d373a9e1bda7cbe",
} as const;
/** ARCHIVED 2026-11-04: b100, asset kept on downloads-v1, not linked. Rollback = set IOS_RELEASE back to these values. */
export const IOS_ARCHIVED_B100 = {
  version: "0.3.19",
  build: 100,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b100.ipa",
  size: "9.9 MB",
  sha256: "e8b2cc10171a9ca4eee0c9396acc5ccf7c7eb1014e2d5e6c45246ef94807c5ae",
} as const;
/** ARCHIVED 2026-11-05: b101, asset kept on downloads-v1, not linked. Rollback = set IOS_RELEASE back to these values. */
export const IOS_ARCHIVED_B101 = {
  version: "0.3.19",
  build: 101,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b101.ipa",
  size: "9.9 MB",
  sha256: "c23dd4e2bfab9a3d164e861310d6538b78989fb37530116b7053e9e5200af1f5",
} as const;
/** ARCHIVED 2026-11-05: b104, asset kept on downloads-v1, not linked. Rollback = set IOS_RELEASE back to these values. */
export const IOS_ARCHIVED_B104 = {
  version: "0.3.19",
  build: 104,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b104.ipa",
  size: "10.4 MB",
  sha256: "cac5d213d36a507d0e9b57549a35ae16080d3334082b9f768c5c10a61e2214a1",
} as const;
/** ARCHIVED 2026-11-05: b106, asset kept on downloads-v1, not linked. Rollback = set IOS_RELEASE back to these values. */
export const IOS_ARCHIVED_B106 = {
  version: "0.3.19",
  build: 106,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b106.ipa",
  size: "10.4 MB",
  sha256: "644abd906970e412aa745ec72caecedbc545cc2edac595ca5b911e0c0615e928",
} as const;
/** b107 combined calling fix (pj-openlounge-ios e7019a7); EAS remote counter assigned CFBundleVersion 109. */
/** ARCHIVED 2026-11-05: b109, asset kept on downloads-v1, not linked. Rollback = set IOS_RELEASE back to these values. */
export const IOS_ARCHIVED_B109 = {
  version: "0.3.19",
  build: 109,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b109.ipa",
  size: "10.0 MB",
  sha256: "9e279b23020715b6c025808698e08e7e62c92537077195902ca60ba5c749bf73",
} as const;
/** ARCHIVED 2026-11-06: b113, asset kept on public/downloads, not linked. Rollback = set IOS_RELEASE back to these values. */
export const IOS_ARCHIVED_B113 = {
  version: "0.3.19",
  build: 113,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.3.19-b113.ipa",
  size: "10.0 MB",
  sha256: "f32f740be2661219911f852592a5103d66b34c071334d63d68d93c1cb5fbcf0b",
} as const;
/** iOS128, iOS130, both iOS131 files, iOS131 call-integration, iOS132, iOS135 and iOS136 remain in public/downloads and direct-hosted (unlinked). */
/** iOS137 also stays in public/downloads and direct-hosted (unlinked). */
/** iOS147 (0.4.0 build 147, Xcode 27.1 SDK) does not open on iOS 27 (needs UIScene). Its file stays in public/downloads and direct-hosted, unlinked. 153 is the rollback file (restore = swap these two objects). 152, 151, 150, 149, 148, 146, 145 and older also stay. */
export const IOS_FALLBACK = {
  version: "0.4.1",
  build: 154,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.4.1-b154.ipa",
  size: "10.2 MB",
  sha256: "8f198de17846979afa89bb1a0f62b21e58c09ce9e229d870e0cfb78c87426d23",
} as const;
/** iOS154: signed ad-hoc 0.4.1 (build 154) from openlounge-ios ol-round7-ios154 f2366c2 (round 7, Donny t6357u: minimize tells the page so the app renders behind a live floating window with video or avatar + name + timer, drag, tap to return, End; own-leg rejoin 'Reconnecting… · m:ss'; call link joins are CallKit calls; mid-call audio loss rejoins). Codemagic build 6b0e5bac15fa971311c6485b (Xcode 26.6, XCTest 140/0, simulator launch smoke iOS 26.5 pass, AdHoc 3, 23 devices). Physical-device calls not yet run. */
/** (was current) iOS153: signed ad-hoc 0.4.0 (build 153) from openlounge-ios ol-round6-ios152 6f7ab93 (152 + one first-frame stage rule; floating MiniCallWindow minimize; instant End, no end card; peer left / dropped waiting state with dimmed avatar and stopped timer). Codemagic build 6b0dcbf35afb1af92989d3a0 (Xcode 26.6, XCTest 136/0, simulator launch smoke iOS 26.5 pass, AdHoc 3, 23 devices). Physical-device calls not yet run. */
/** (was current) iOS152: signed ad-hoc 0.4.0 (build 152) from openlounge-ios ol-round6-ios152 ee717b0 (round 6: remote video surface mounted under the avatar until the first frame — fixes no remote video on iPhone since b149; native marimba ringback; join chime). Codemagic build 6b0d79904f0133635c68ed7f (Xcode 26.6, XCTest 135/0, simulator launch smoke pass, AdHoc 3). Physical-device calls not yet run. */
/** (was current) iOS151: signed ad-hoc 0.4.0 (build 151) from openlounge-ios ol-round6-middle-link 430ae15 (no minimize chevron / green in-call bar). Codemagic build 6b0d06adc8b3a85d7402aa0d (Xcode 26.6 / iphoneos26.5, XCTest 132/0, simulator launch smoke iOS 26.5 pass, AdHoc 3). Physical-device calls not yet run. */
/** (was current) iOS150: signed ad-hoc 0.4.0 (build 150) from openlounge-ios ol-round6-caller-banner 09bc728. Codemagic build 6b0ce2988eeb8caf6f0e4503 (XCTest 132/0, smoke pass, AdHoc 3). */
/** (was current) iOS149: signed ad-hoc 0.4.0 (build 149) from openlounge-ios ol-round4 1cd9fe7. Codemagic build 6b0c90c863d392de6447cc2e. */
/** iOS155: signed ad-hoc 0.4.2 (build 155) from openlounge-ios cos120-ios 9f335f2 (ignore server media-lost while peer is marked left in a link room; CallKit deactivation on link joins takes reset path while connected/reconnecting instead of local-hangup). Codemagic build 6b2d8bb279f64401fc8e30ba (Xcode 26.6, XCTest 143/0, simulator launch smoke iOS 26.5 pass, AdHoc 3, 23 devices). Physical-device calls not yet run. */
export const IOS_RELEASE = {
  version: "0.4.2",
  build: 155,
  bundleId: "com.donnydey.openlounge",
  file: "/downloads/openlounge-ios-0.4.2-b155.ipa",
  size: "10.2 MB",
  sha256: "81fc5d8a67e6a0f6f22d208f9de4f05ed16bf6ed1dfb2958abd8675bdb879fd4",
  qualifier: "test",
} as const;

export const CALLING_RELEASE_NOTICE = "Latest signed calling-update test builds. Build and signing checks passed; physical-device and normal-network audio/video calling validation are still pending. Signal-identical behavior is not verified.";

export const releaseLabel = (r: { version: string; build: number; qualifier?: string }) => r.qualifier ? `${r.version} (build ${r.build}, ${r.qualifier})` : `${r.version} (build ${r.build})`;
export const IOS_MANIFEST_URL = "https://openlounge.app/downloads/openlounge-ios.plist";

// Current builds are hosted directly; this host is only for archived legacy release assets.
export const BINARY_HOST = "https://github.com/donnydey22/openlounge/releases/download/downloads-v1";
export const binaryUrl = (file: string) => file === ANDROID_RELEASE.file || file === ANDROID_FALLBACK.file || file === IOS_RELEASE.file || file === IOS_FALLBACK.file ? `https://openlounge.app${file}` : `${BINARY_HOST}/${file.split("/").pop()}`;
