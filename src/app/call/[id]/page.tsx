"use client";

// Deep link for a call: push notification tap ("Incoming call") or the native Accept button (/call/<id>?accept=1).
import { useParams } from "next/navigation";
import { CallLinkView } from "@/components/calls/CallLinkView";

export default function CallLinkPage() {
  const { id } = useParams<{ id: string }>();
  return <CallLinkView id={String(id)} />;
}
