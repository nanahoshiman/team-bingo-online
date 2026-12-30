"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { obsOverlayPath, obsTokenPattern } from "@/lib/obs-stream";

export default function FixedObsPage() {
  const { token } = useParams<{ token: string }>();
  const [resolved, setResolved] = useState<{ token: string; path: string | null } | null>(null);

  useEffect(() => {
    if (!obsTokenPattern.test(token)) return;
    const reader = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { db: { timeout: 15000, retry: false }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
    );
    let active = true;
    let delay = 4000;
    let timer: ReturnType<typeof setTimeout>;
    const request = new AbortController();
    async function refresh() {
      try {
        const { data, error } = await reader.rpc("resolve_obs_stream", { p_token: token }).abortSignal(request.signal);
        if (error) throw error;
        delay = 4000;
        if (active) setResolved({ token, path: obsOverlayPath(data) });
      } catch {
        delay = Math.min(60000, delay * 2);
        if (active) setResolved({ token, path: null });
      } finally {
        if (active) timer = setTimeout(refresh, delay);
      }
    }
    void refresh();
    return () => {
      active = false;
      request.abort();
      clearTimeout(timer);
    };
  }, [token]);

  const path = resolved?.token === token ? resolved.path : null;
  return (
    <main style={{ position: "fixed", inset: 0, background: "transparent" }}>
      <style>{'html, body { background: transparent !important; overflow: hidden; }'}</style>
      {path ? (
        <iframe key={path} src={path} title="OBS配信用画面" referrerPolicy="no-referrer" tabIndex={-1}
          style={{ width: "100%", height: "100%", border: 0, background: "transparent", pointerEvents: "none" }} />
      ) : (
        <span style={{ position: "absolute", bottom: 18, left: 18, background: "#1b102c", color: "white", borderRadius: 12, padding: "8px 14px", fontFamily: "sans-serif" }}>
          配信待機中
        </span>
      )}
    </main>
  );
}
