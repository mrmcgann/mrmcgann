import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { api, pub } from "./api";
import { forgetPushToken, syncPushToken } from "./push";
import type { AppConfig, Me } from "./types";
import { sellNoun, type CategoryKey } from "@/lib/vehicles";

interface SessionValue {
  ready: boolean;
  session: Session | null;
  me: Me | null;
  config: AppConfig | null;
  signedIn: boolean;
  watched: Set<number>;
  refresh: () => Promise<Me | null>;
  toggleWatch: (lotId: number) => Promise<boolean>;
  signOut: () => Promise<void>;
  setUnread: (n: number) => void;
}

const Ctx = createContext<SessionValue | null>(null);

// Who's signed in, their profile and verification steps (from /api/me, the same call
// the website makes), the watchlist ids, and app settings (fees, contact details).
export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [ready, setReady] = useState(false);
  const [watched, setWatched] = useState<Set<number>>(new Set());
  const lastUser = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const m = await api<Me>("/api/me?watched=1");
      setMe(m);
      setWatched(new Set(m.watched || []));
      return m;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    pub<AppConfig>("/api/app/config").then(setConfig).catch(() => undefined);
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      lastUser.current = data.session?.user.id || null;
      if (data.session) { await refresh(); void syncPushToken(); }
      setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      const uid = s?.user.id || null;
      if (uid !== lastUser.current) {
        lastUser.current = uid;
        if (uid) { void refresh(); void syncPushToken(); }
        else { setMe(null); setWatched(new Set()); }
      }
      if (event === "SIGNED_OUT") { setMe(null); setWatched(new Set()); }
    });
    return () => sub.subscription.unsubscribe();
  }, [refresh]);

  const toggleWatch = useCallback(async (lotId: number) => {
    const on = !watched.has(lotId);
    setWatched((w) => { const n = new Set(w); if (on) n.add(lotId); else n.delete(lotId); return n; });
    try {
      await api("/api/watch", { body: { lotId, on } });
    } catch {
      setWatched((w) => { const n = new Set(w); if (on) n.delete(lotId); else n.add(lotId); return n; });
      return !on;
    }
    return on;
  }, [watched]);

  const signOut = useCallback(async () => {
    await forgetPushToken().catch(() => undefined);
    await supabase.auth.signOut().catch(() => undefined);
    setMe(null);
    setWatched(new Set());
  }, []);

  const setUnread = useCallback((n: number) => {
    setMe((m) => (m?.profile ? { ...m, profile: { ...m.profile, unread: n } } : m));
  }, []);

  const value = useMemo<SessionValue>(() => ({
    ready, session, me, config, signedIn: !!session && !!me?.user, watched, refresh, toggleWatch, signOut, setUnread,
  }), [ready, session, me, config, watched, refresh, toggleWatch, signOut, setUnread]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

export const STEP_NAMES: Record<number, string> = { 1: "Create your account", 2: "Your details", 3: "Verify your mobile", 4: "Bidding deposit", 5: "Verify your ID" };
/** Step 4 in the card-hold mode (migration 40) is a card, not a deposit; on the marketplace ('direct') it's the top-up that
 *  authenticates the member (migration 50). */
export const stepName = (n: number, payMode?: string | null) =>
  n === 4 && payMode === "hold" ? "Add a credit or debit card" : n === 4 && payMode === "direct" ? "Top up to get authenticated" : STEP_NAMES[n];

/** Tyrebiter the reference site's way (settings selling.model 'platform'): on until the server says otherwise, since it's what
 *  the business runs; an older server that doesn't say gets the agent screens it was built for. */
export function useMarket() {
  const { config } = useSession();
  return config ? !!config.marketplace : true;
}

/** What we sell, in one word ("truck" while trucks are all we sell; "vehicle" when it's more than one kind; "listing"
 *  on the marketplace, where it can be anything from a boat to a set of wheels). */
export function useNoun() {
  const { config } = useSession();
  if (!config || config.marketplace) return "listing";
  return sellNoun((config.sell?.categories?.length ? config.sell.categories : ["trucks"]) as CategoryKey[]);
}
