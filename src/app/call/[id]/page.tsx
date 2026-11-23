"use client";

// Deep link for a call: push notification tap ("Incoming call") or the native Accept button (/call/<id>?accept=1).
// Hands the call to the global call engine, then shows the chat with that person underneath the call screen.
import { useEffect, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Loader2, PhoneOff } from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { callEngine } from "@/lib/calls/engine";

export default function CallLinkPage() {
  const { id } = useParams<{ id: string }>();
  const q = useSearchParams();
  const router = useRouter();
  const { connected, me } = useApp();
  const [failure, setFailure] = useState<string | null>(null);
  const [peerId, setPeerId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const done = useRef(false);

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

  return (
    <div className="flex h-full min-h-[60dvh] flex-col items-center justify-center gap-3 text-zinc-400">
      {failure ? (
        <>
          <PhoneOff className="h-8 w-8" />
          <div className="max-w-xs text-center text-sm">{failure}</div>
          {!/revoked|ended|isn't available/i.test(failure) && (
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
