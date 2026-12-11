"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { obsTokenPattern } from "@/lib/obs-stream";
import { tokuomaFighters } from "@/lib/tokuoma";
import type { WatchRoom } from "../../match-types";

export default function TokuomaWatchPage() {
  const { token } = useParams<{ token: string }>();
  return <Overlay key={token} token={token} />;
}

function Overlay({ token }: { token: string }) {
  const [room, setRoom] = useState<WatchRoom | null>(null);
  useEffect(() => {
    if (!obsTokenPattern.test(token)) return;
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const sync = async () => {
      try {
        const response = await fetch(`/api/tokuoma/watch?token=${token}`, { signal: request.signal, cache: "no-store" });
        const result = response.ok ? await response.json() as { room: WatchRoom } : null;
        if (!request.signal.aborted) setRoom(result?.room ?? null);
      } catch {
        if (!request.signal.aborted) setRoom(null);
      } finally {
        if (!request.signal.aborted) timer = setTimeout(sync, 2500);
      }
    };
    void sync();
    return () => { request.abort(); clearTimeout(timer); };
  }, [token]);

  return <main className="fixed inset-0 flex items-start justify-start overflow-hidden bg-transparent p-2 text-white sm:p-4">
    <style>{'html, body { background: transparent !important; overflow: hidden; }'}</style>
    <section className="zoom-[1.1] w-full max-w-[28rem] min-w-0 rounded-xl border border-white/25 bg-slate-950/95 p-2 shadow-lg sm:p-3" aria-label="特おまの配信画面">
      <div className="mb-1 flex justify-between gap-2 text-xs font-bold text-violet-200 sm:text-sm"><span>🎭 特おま</span>
        <span>{!room ? "配信待機中" : room.view.phase === "draft" ? "キャラ選択中" : room.view.phase === "finished" ? "対戦終了" : `第${room.view.round}戦`}</span></div>
      {room && <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">{room.view.players.flatMap((player, index) => [index === 1 ? <span key="versus" className="text-xs font-black text-white/60">VS</span> : null,
        <div key={index} className={`min-w-0 rounded-lg border px-2 py-1.5 ${index === 0 ? "border-rose-400/70 bg-rose-950/75" : "border-sky-400/70 bg-sky-950/75"}`}>
          <div className="truncate font-bold">{room.players[index]?.name}</div>
          {player.active && <div>{tokuomaFighters.find(fighter => fighter.id === player.active)?.name ?? "未選択"} ／ ストック {player.stocks}</div>}
          <div>残り {3 - player.losses} 体</div>
        </div>])}</div>}
    </section>
  </main>;
}
