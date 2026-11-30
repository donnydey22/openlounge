"use client";

// Deep link for a call: push notification tap ("Incoming call") or the native Accept button (/call/<id>?accept=1).
// Hands the call to the global call engine, then shows the chat with that person underneath the call screen.
import { callPagePath } from "@/lib/calls/slug";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, PhoneOff } from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { callEngine } from "@/lib/calls/engine";
import { CallLinkLanding } from "@/components/calls/CallLinkLanding";

/** /call/<id> and /r/<abc-defg-hij> (posted unique room, Donny t6339u-t6341u): same join flow. */
export function CallLinkView({ id }: { id: string }) {
  const q = useSearchParams();
  const router = useRouter();
  const { connected, me, status } = useApp();
  const [failure, setFailure] = useState<string | null>(null);
  const [android, setAndroid] = useState(false);
  const [peerId, setPeerId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const done = useRef(false);

  useEffect(() => { setAndroid(/Android/i.test(navigator.userAgent)); }, []);

  useEffect(() => {
    if (done.current || !connected || !me || !id) return;
    done.current = true;
    void callEngine.openFromLink(String(id), q.get("accept") === "1").then((r) => {
      setPeerId(r.peerId);
      if (r.ended) {
        setFailure(r.error || "Call ended");
        done.current = false;
      } else router.replace(r.peerId ? `/messages/${r.peerId}` : "/messages");
    });
  }, [connected, me, id, q, router, attempt]);

  if (status === "signedOut") {
    const callId = String(id);
    const signIn = () => {
      const params = new URLSearchParams(q.toString()); params.set("signin", "1");
      router.replace(`${callPagePath(callId)}?${params.toString()}`);
    };
    return <CallLinkLanding callId={callId} android={android} onSignIn={signIn} />;
  }

  return (
    <div className="flex h-full min-h-[60dvh] flex-col items-center justify-center gap-3 text-zinc-400">
      {failure ? (
        <>
          <PhoneOff className="h-8 w-8" />
          <div className="max-w-xs text-center text-sm">{failure}</div>
          {!/revoked/i.test(failure) && (
            <button type="button" className="rounded-full bg-emerald-500 px-4 py-2 text-sm font-semibold text-on-accent" onClick={() => { setFailure(null); setAttempt((n) => n + 1); }}>
              Try again
            </button>
          )}
          <button type="button" className="text-sm text-emerald-400 hover:underline" onClick={() => router.replace(peerId ? `/messages/${peerId}` : "/messages")}>Back to chat</button>
        </>
      ) : (
        <Loader2 className="h-6 w-6 animate-spin" />
      )}
    </div>
  );
}
