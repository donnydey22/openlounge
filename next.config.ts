import type { NextConfig } from "next";

// Short git SHA for Settings "Open Lounge web · <sha>" (Railway sets RAILWAY_GIT_COMMIT_SHA at build).
const gitCommit =
  process.env.NEXT_PUBLIC_GIT_COMMIT ||
  process.env.RAILWAY_GIT_COMMIT_SHA ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  "";

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_GIT_COMMIT: gitCommit,
  },
  // Strict mode double-mounts effects in dev, which would churn room joins,
  // WebSocket subscriptions and LiveKit connections. Off for a smoother realtime dev experience.
  reactStrictMode: false,
  // Hide the floating dev badge so it doesn't cover the room's bottom bar.
  devIndicators: false,
  poweredByHeader: false,
  compress: true, // gzip from the Node server (Railway's edge doesn't re-compress)
  // drop console.log/info/debug from the client bundle in production (warn/error stay for diagnostics)
  compiler: { removeConsole: process.env.NODE_ENV === "production" ? { exclude: ["error", "warn"] } : false },
  experimental: { optimizePackageImports: ["lucide-react", "livekit-client"] },
  // HTML must not be cached for a year — Android WebView / CDNs were serving a stale
  // bundle where "Let's go" stayed grey until a title was typed. Static chunks stay immutable.
  // Share links: openlounge.app/@handle → public profile card with Open Graph preview
  async rewrites() {
    return [{ source: "/@:handle([A-Za-z0-9_]{1,30})", destination: "/u/:handle" }];
  },
  // Current and prior shipped binaries stay direct-hosted; older archived links may redirect to release assets.
  async redirects() {
    return [{ source: "/downloads/:file((?!(?:openlounge-0\\.3\\.30-47\\.apk|openlounge-ios-0\\.3\\.19-b117\\.ipa|openlounge-0\\.3\\.35-52\\.apk|openlounge-0\\.3\\.36-53\\.apk|openlounge-0\\.3\\.37-54\\.apk|openlounge-0\\.3\\.37-54-ol-call-integration\\.apk|openlounge-ios-0\\.3\\.20-b128\\.ipa|openlounge-ios-0\\.4\\.0-b130\\.ipa|openlounge-ios-0\\.4\\.0-b131\\.ipa|openlounge-ios-0\\.4\\.0-b131-ol-call-integration\\.ipa|openlounge-0\\.3\\.38-55\\.apk|openlounge-ios-0\\.4\\.0-b132\\.ipa|openlounge-0\\.3\\.40-57\\.apk|openlounge-ios-0\\.4\\.0-b135\\.ipa|openlounge-0\\.3\\.41-58-test-logs\\.apk|openlounge-ios-0\\.4\\.0-b136\\.ipa|openlounge-0\\.3\\.42-59\\.apk|openlounge-ios-0\\.4\\.0-b137\\.ipa|openlounge-0\\.3\\.44-61\\.apk|openlounge-ios-0\\.4\\.0-b140\\.ipa|openlounge-0\\.3\\.43-60\\.apk|openlounge-0\\.3\\.45-62\\.apk|openlounge-ios-0\\.4\\.0-b141\\.ipa|openlounge-0\\.3\\.46-63\\.apk|openlounge-ios-0\\.4\\.0-b142\\.ipa|openlounge-0\\.3\\.47-64\\.apk|openlounge-ios-0\\.4\\.0-b143\\.ipa|openlounge-0\\.3\\.48-65\\.apk|openlounge-ios-0\\.4\\.0-b144\\.ipa|openlounge-0\\.3\\.49-66\\.apk|openlounge-0\\.3\\.50-67\\.apk|openlounge-ios-0\\.4\\.0-b145\\.ipa|openlounge-0\\.3\\.51-68\\.apk|openlounge-ios-0\\.4\\.0-b146\\.ipa|openlounge-0\\.3\\.52-69\\.apk|openlounge-ios-0\\.4\\.0-b147\\.ipa|openlounge-ios-0\\.4\\.0-b148\\.ipa|openlounge-0\\.3\\.53-70\\.apk|openlounge-ios-0\\.4\\.0-b149\\.ipa|openlounge-0\\.3\\.54-71\\.apk|openlounge-ios-0\\.4\\.0-b150\\.ipa|openlounge-0\\.3\\.55-72\\.apk|openlounge-ios-0\\.4\\.0-b151\\.ipa|openlounge-0\\.3\\.56-73\\.apk|openlounge-ios-0\\.4\\.0-b152\\.ipa|openlounge-ios-0\\.4\\.0-b153\\.ipa|openlounge-0\\.3\\.57-74\\.apk|openlounge-0\\.3\\.58-75\\.apk|openlounge-ios-0\\.4\\.1-b154\\.ipa|openlounge-0\\.3\\.59-76\\.apk|openlounge-ios-0\\.4\\.2-b155\\.ipa)$)[A-Za-z0-9._-]+\\.(?:ipa|apk))", destination: "https://github.com/donnydey22/openlounge/releases/download/downloads-v1/:file", permanent: false }];
  },
  async headers() {
    return [
      {
        source: "/.well-known/assetlinks.json",
        headers: [{ key: "Content-Type", value: "application/json" }, { key: "Cache-Control", value: "public, max-age=300" }],
      },
      {
        source: "/.well-known/apple-app-site-association",
        headers: [{ key: "Content-Type", value: "application/json" }, { key: "Cache-Control", value: "public, max-age=300" }],
      },
      {
        source: "/_next/static/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // brand/icon assets: content changes ship with new file names only via deploys; cache a day, revalidate after
        source: "/:dir(icons|brand)/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      {
        // animated emoji (versioned folder: a re-encode ships as /emoji/v2/…) — cache forever
        source: "/emoji/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/downloads/:file*.apk",
        headers: [
          { key: "Content-Type", value: "application/vnd.android.package-archive" },
          { key: "Content-Disposition", value: "attachment" },
          { key: "Cache-Control", value: "public, max-age=300" },
        ],
      },
      {
        source: "/downloads/:file*.ipa",
        headers: [
          { key: "Content-Type", value: "application/octet-stream" },
          { key: "Cache-Control", value: "public, max-age=300" },
        ],
      },
      {
        source: "/downloads/:file*.plist",
        headers: [
          { key: "Content-Type", value: "application/xml" },
          { key: "Cache-Control", value: "no-cache" },
        ],
      },
      {
        source: "/((?!_next/static|icons|brand|emoji/|downloads/|lp/img/|sp/img/).*)", // lp/sp images: versioned/content-keyed URLs set their own immutable caching
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-cache, no-store, max-age=0, must-revalidate",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
