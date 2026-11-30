import { callPagePath } from "@/lib/calls/slug";
export function callAppHref(callId: string, android: boolean) {
  const httpsUrl = `https://openlounge.app${callPagePath(callId)}`;
  return android
    ? `intent://call/${callId}#Intent;scheme=openlounge;package=com.donnydey.openlounge;S.browser_fallback_url=${encodeURIComponent(httpsUrl)};end`
    : `openlounge://call/${callId}`;
}

export function CallLinkLanding({ callId, android, onSignIn }: { callId: string; android: boolean; onSignIn: () => void }) {
  return (
    <main className="flex h-full min-h-[60dvh] flex-col items-center justify-center gap-4 px-6 text-center text-zinc-300">
      <h1 className="text-xl font-semibold text-zinc-100">Join Open Lounge call</h1>
      <a className="rounded-full bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-on-accent" href={callAppHref(callId, android)}>Open in app</a>
      <button type="button" className="rounded-full bg-zinc-800 px-5 py-2.5 text-sm font-semibold" onClick={onSignIn}>Sign in to join on the web</button>
      <a className="text-sm text-emerald-400 hover:underline" href="/download">Get the app</a>
    </main>
  );
}
