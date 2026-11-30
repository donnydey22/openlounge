"use client";

import { usePathname } from "next/navigation";
import { useApp } from "./AppProvider";
import { AuthFlow } from "./auth/AuthFlow";

/** Pages reachable without a session (email links, OAuth return) — they render on their own, no splash / sign-in gate. */
export const PUBLIC_AUTH_PAGES = ["/forgot-password", "/reset-password", "/verify-email", "/auth/complete"];

export function AuthGate({ children }: { children: React.ReactNode }) {
  const { status, onboarding } = useApp();
  const pathname = usePathname() ?? "";
  // window.location, not useSearchParams(): the gate wraps every page, and useSearchParams() there made `next build`
  // bail out of prerendering "/" and "/admin/creator" (missing-suspense-with-csr-bailout), so the build failed.
  const signin = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("signin") : null;
  if (PUBLIC_AUTH_PAGES.includes(pathname.replace(/\/+$/, ""))) return <>{children}</>;
  // A durable call URL is public only as a landing page. ?signin=1 mounts the normal AuthFlow at that same URL,
  // so the existing return path restores this exact room immediately after authentication.
  const callRoom = /^\/call\/[A-Za-z0-9_-]{1,64}\/?$/.test(pathname) || /^\/r\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(pathname);
  if (status === "signedOut" && callRoom && signin !== "1") return <>{children}</>;
  // public pages: shared profile links (/@handle → /u/handle), creator brand links (/r/<slug>, never a call room's
  // 3-4-3 code: that one is the call landing above and needs sign-in to join), privacy notes and Terms of Use
  if (!callRoom && /^\/(u\/|r\/|@|%40|privacy|terms|download)/.test(pathname)) return <>{children}</>;
  // AuthFlow stays mounted from "signedOut" straight into post-signup onboarding steps
  if (status === "signedOut" || (status === "ready" && onboarding)) return <AuthFlow />;
  if (status !== "ready") {
    return (
      // neutral splash while the stored session is checked (no text: nothing to read, nothing alarming)
      <div className="flex min-h-dvh flex-col items-center justify-center" data-testid="splash" aria-busy="true" aria-label="Open Lounge">
        <span className="ol-splash-mic text-[64px] leading-none" aria-hidden="true">🎙️</span>
      </div>
    );
  }
  return <>{children}</>;
}
