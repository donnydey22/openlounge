"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, ChevronRight, FileText, HardDrive, LifeBuoy, ShieldAlert, ShieldCheck, Loader2, LogOut, MessageCircle, Moon, Sparkles, Sun, UserPlus, Download } from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { TopBar } from "@/components/TopBar";
import { Avatar } from "@/components/Avatar";
import { ThemePicker } from "@/components/ThemePicker";
import { NotificationToggle } from "@/components/NotificationToggle";
import { useTheme } from "@/components/ThemeProvider";
import { Sheet } from "@/components/Sheet";
import { InterestChips } from "@/components/profile/InterestChips";
import { SocialLinksForm } from "@/components/profile/SocialLinksForm";
import { SignInMethods } from "@/components/settings/SignInMethods";
import { DeleteAccount } from "@/components/settings/DeleteAccount";
import { AppLockToggle } from "@/components/settings/AppLockToggle";
import { BlockedAccounts } from "@/components/settings/BlockedAccounts";
import { useSafety } from "@/lib/safety";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/support";
import { MonetSettingsRows } from "@/components/premium/MonetSettingsRows";
import { DataSaverRow } from "@/components/media/DataSaverRow";
import { appBuildLabel } from "@/lib/appBuild";

const GLOBAL_NETWORK_SITES = [
  { name: "Whatido", href: "https://whatido.app", icon: "/ecosystem/whatido.svg", pad: true, current: false },
  { name: "Vocal Cloner", href: "https://vocalcloner.com", icon: "/ecosystem/vocalcloner.svg", pad: false, current: false },
  { name: "Beats Place", href: "https://beatsplace.com", icon: "/ecosystem/beatsplace.svg", pad: false, current: false },
  { name: "Open Lounge", href: "https://openlounge.app", icon: "/ecosystem/openlounge.svg", pad: false, current: true },
  { name: "Telehotwire", href: "https://telehotwire.com", icon: "/ecosystem/telehotwire.png", pad: true, current: false },
  { name: "Chatswap", href: "https://chatswop.com", icon: "/ecosystem/chatswap.png", pad: false, current: false },
] as const;

export default function SettingsPage() {
  const { me, signOut, updateMe, setMeLocal, toast, reportError } = useApp();
  const { theme, setTheme } = useTheme();
  const router = useRouter();
  const [interestsOpen, setInterestsOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>(me?.interests ?? []);
  const [busy, setBusy] = useState(false);
  const [buildLabel, setBuildLabel] = useState("Open Lounge web");
  const { admin } = useSafety(me?.id);

  useEffect(() => {
    setBuildLabel(appBuildLabel());
  }, []);

  useEffect(() => {
    if (interestsOpen) setSelected(me?.interests ?? []);
  }, [interestsOpen, me?.interests]);

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-2xl px-4 pt-6 pb-[calc(6rem+env(safe-area-inset-bottom))]">
        <h1 className="mb-6 text-2xl font-bold tracking-tight">Settings</h1>

        <section className="mb-8">
          <h2 className="mb-1 text-xs font-semibold tracking-wide text-zinc-500 uppercase">Appearance</h2>
          <p className="mb-3 text-sm text-zinc-400">Choose a white or black layout. Saved on this device.</p>
          <ThemePicker />
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="mt-3 flex w-full items-center justify-between rounded-2xl border border-white/5 bg-zinc-900/70 px-4 py-3 text-sm"
          >
            <span className="flex items-center gap-2">
              {theme === "dark" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />} Dark mode
            </span>
            <span
              role="switch"
              aria-checked={theme === "dark"}
              className={"relative h-6 w-11 rounded-full transition " + (theme === "dark" ? "bg-emerald-500" : "bg-zinc-700")}
            >
              <span
                className={
                  "absolute top-0.5 h-5 w-5 rounded-full bg-[#fff] shadow transition-all " + (theme === "dark" ? "left-[22px]" : "left-0.5")
                }
              />
            </span>
          </button>
          <NotificationToggle />
          <AppLockToggle />
        </section>

        <section className="mb-8">
          <h2 className="mb-3 text-xs font-semibold tracking-wide text-zinc-500 uppercase">Account</h2>
          <div className="overflow-hidden rounded-2xl border border-white/5 bg-zinc-900/70">
            {me && (
              <Link href={`/profile/${me.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-white/5">
                <Avatar name={me.name} color={me.color} photo={me.photoUrl} size="sm" online />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{me.name}</div>
                  <div className="truncate text-xs text-zinc-500">
                    @{me.username}
                    {me.phoneMasked ? ` · ${me.phoneMasked}` : ""}
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-zinc-500" />
              </Link>
            )}
            <button
              onClick={() => setInterestsOpen(true)}
              className="flex w-full items-center gap-3 border-t border-white/5 px-4 py-3 text-left text-sm hover:bg-white/5"
            >
              <Sparkles className="h-4 w-4 text-zinc-400" />
              <span className="flex-1">
                Interests
                {me?.interests?.length ? (
                  <span className="ml-2 text-xs text-zinc-500">{me.interests.length} selected</span>
                ) : null}
              </span>
              <ChevronRight className="h-4 w-4 text-zinc-500" />
            </button>
            <Link href="/settings/notifications" className="flex items-center gap-3 border-t border-white/5 px-4 py-3 text-sm hover:bg-white/5">
              <Bell className="h-4 w-4 text-zinc-400" /> <span className="flex-1">Notifications</span>
              <ChevronRight className="h-4 w-4 text-zinc-500" />
            </Link>
            <DataSaverRow />
            <Link href="/settings/storage" className="flex items-center gap-3 border-t border-white/5 px-4 py-3 text-sm hover:bg-white/5" data-testid="storage-link">
              <HardDrive className="h-4 w-4 text-zinc-400" /> <span className="flex-1">Storage &amp; data</span>
              <ChevronRight className="h-4 w-4 text-zinc-500" />
            </Link>
            <MonetSettingsRows signedIn={!!me} />
            <BlockedAccounts meId={me?.id} toast={toast} />
            <Link href="/invite" className="flex items-center gap-3 border-t border-white/5 px-4 py-3 text-sm hover:bg-white/5">
              <UserPlus className="h-4 w-4 text-zinc-400" /> <span className="flex-1">Invite friends</span>
              <ChevronRight className="h-4 w-4 text-zinc-500" />
            </Link>
            <Link href="/download" className="flex items-center gap-3 border-t border-white/5 px-4 py-3 text-sm hover:bg-white/5">
              <Download className="h-4 w-4 text-zinc-400" /> <span className="flex-1">get the app</span>
              <ChevronRight className="h-4 w-4 text-zinc-500" />
            </Link>
            <Link href="/messages" className="flex items-center gap-3 border-t border-white/5 px-4 py-3 text-sm hover:bg-white/5">
              <MessageCircle className="h-4 w-4 text-zinc-400" /> <span className="flex-1">Messages</span>
              <ChevronRight className="h-4 w-4 text-zinc-500" />
            </Link>
            <button
              onClick={() => {
                signOut();
                router.push("/");
              }}
              className="flex w-full items-center gap-3 border-t border-white/5 px-4 py-3 text-left text-sm text-red-400 hover:bg-red-500/10"
            >
              <LogOut className="h-4 w-4" /> Sign out / switch user
            </button>
          </div>
        </section>

        <SocialLinksForm me={me} onSaved={setMeLocal} toast={toast} />
        <SignInMethods />
        <DeleteAccount onDeleted={() => signOut()} toast={toast} />

        <section className="mb-8">
          <h2 className="mb-3 text-xs font-semibold tracking-wide text-zinc-500 uppercase">Safety &amp; legal</h2>
          <div className="overflow-hidden rounded-2xl border border-white/5 bg-zinc-900/70">
            <Link href="/terms" className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-white/5">
              <FileText className="h-4 w-4 text-zinc-400" /> <span className="flex-1">Terms of Use</span>
              <ChevronRight className="h-4 w-4 text-zinc-500" />
            </Link>
            <Link href="/privacy" className="flex items-center gap-3 border-t border-white/5 px-4 py-3 text-sm hover:bg-white/5">
              <ShieldCheck className="h-4 w-4 text-zinc-400" /> <span className="flex-1">Privacy policy</span>
              <ChevronRight className="h-4 w-4 text-zinc-500" />
            </Link>
            <a href={SUPPORT_MAILTO} className="flex items-center gap-3 border-t border-white/5 px-4 py-3 text-sm hover:bg-white/5">
              <LifeBuoy className="h-4 w-4 text-zinc-400" />
              <span className="min-w-0 flex-1">
                Contact &amp; support <span className="block truncate text-xs text-zinc-500">{SUPPORT_EMAIL}</span>
              </span>
              <ChevronRight className="h-4 w-4 text-zinc-500" />
            </a>
            {admin && (
              <Link href="/admin/reports" className="flex items-center gap-3 border-t border-white/5 px-4 py-3 text-sm hover:bg-white/5">
                <ShieldAlert className="h-4 w-4 text-amber-400" /> <span className="flex-1">Reports (admin)</span>
                <ChevronRight className="h-4 w-4 text-zinc-500" />
              </Link>
            )}
          </div>
        </section>

        <section className="mb-8" data-testid="settings-global-network" aria-labelledby="settings-global-network-heading">
          <h2 id="settings-global-network-heading" className="mb-3 text-xs font-semibold tracking-wide text-zinc-500 uppercase">
            The Global Network
          </h2>
          <div className="overflow-hidden rounded-2xl border border-white/5 bg-zinc-900/70 p-3.5">
            <p className="mb-3 text-xs text-zinc-400">Apps in The Global Network family.</p>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {GLOBAL_NETWORK_SITES.map((site) =>
                site.current ? (
                  <div
                    key={site.name}
                    aria-current="page"
                    title={site.name + " (Current app)"}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2 py-3 text-center"
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#fff] shadow-sm ring-1 ring-black/10">
                      <img
                        src={site.icon}
                        alt={site.name}
                        width={44}
                        height={44}
                        loading="lazy"
                        className={site.pad ? "h-full w-full object-contain p-1" : "h-full w-full object-cover"}
                      />
                    </span>
                    <span className="text-xs font-semibold leading-tight text-zinc-100">{site.name}</span>
                    <span className="text-[10px] font-semibold leading-none text-emerald-400">Current app</span>
                  </div>
                ) : (
                  <a
                    key={site.name}
                    href={site.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={site.name}
                    className="flex flex-col items-center justify-center gap-2 rounded-xl border border-white/5 bg-zinc-950/60 px-2 py-3 text-center transition hover:bg-white/5"
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#fff] shadow-sm ring-1 ring-black/10">
                      <img
                        src={site.icon}
                        alt={site.name}
                        width={44}
                        height={44}
                        loading="lazy"
                        className={site.pad ? "h-full w-full object-contain p-1" : "h-full w-full object-cover"}
                      />
                    </span>
                    <span className="text-xs font-semibold leading-tight text-zinc-100">{site.name}</span>
                  </a>
                )
              )}
            </div>
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-xs font-semibold tracking-wide text-zinc-500 uppercase">About</h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            Open Lounge is a place for live audio conversations. Drop into a room, chat, and message the people you follow.
          </p>
          <p className="mt-3 text-xs leading-relaxed text-zinc-500" data-testid="about-licenses">
            Animated emoji by Google (
            <a href="https://googlefonts.github.io/noto-emoji-animation/" target="_blank" rel="noopener noreferrer" className="underline hover:text-zinc-300">
              Noto Emoji Animation
            </a>
            ), licensed under{" "}
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer" className="underline hover:text-zinc-300">
              CC BY 4.0
            </a>
            .{" "}
            <Link href="/terms#credits" className="underline hover:text-zinc-300">
              Credits
            </Link>
          </p>
          <p className="mt-3 text-xs text-zinc-500" data-testid="about-copyright">© Global Network LLC 2026</p>
        </section>

        <p
          className="mt-10 mb-2 text-center text-[11px] leading-snug text-zinc-600"
          data-testid="app-version"
          aria-label="App version"
        >
          {buildLabel}
        </p>
      </main>

      <Sheet open={interestsOpen} onClose={() => setInterestsOpen(false)} title="Your interests">
        <p className="mb-4 text-sm text-zinc-400">Same chips as signup — edit anytime. Open Lounge&apos;s own categories.</p>
        <InterestChips selected={selected} onChange={setSelected} />
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await updateMe({ interests: selected });
              toast("Interests updated");
              setInterestsOpen(false);
            } catch (e) {
              reportError(e);
            } finally {
              setBusy(false);
            }
          }}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-emerald-500 py-3.5 font-semibold text-on-accent hover:bg-emerald-400 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {busy ? "Saving…" : selected.length ? `Save (${selected.length})` : "Clear interests"}
        </button>
      </Sheet>
    </>
  );
}
