"use client";

import { useParams } from "next/navigation";
import Image from "next/image";
import { Fragment, useEffect, useState } from "react";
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
    let delay = 2500;
    let timer: ReturnType<typeof setTimeout>;
    const sync = async () => {
      try {
        const response = await fetch(`/api/tokuoma/watch?token=${token}`, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]), cache: "no-store" });
        if (!response.ok) throw new Error("Watch unavailable");
        delay = 2500;
        const result = await response.json() as { room: WatchRoom };
        if (!request.signal.aborted) setRoom(result?.room ?? null);
      } catch {
        delay = Math.min(60000, delay * 2);
        if (!request.signal.aborted) setRoom(null);
      } finally {
        if (!request.signal.aborted) timer = setTimeout(sync, delay);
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
      {room && <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        {room.view.players.map((player, index) => {
          const fighter = tokuomaFighters.find(({ id }) => id === player.active);
          const color = index === 0 ? "border-rose-400/70 bg-rose-950/75" : "border-sky-400/70 bg-sky-950/75";
          return (
            <Fragment key={index}>
              {index === 1 && <span className="text-xs font-black text-white/60">VS</span>}
              <div className={`flex min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 sm:gap-2 ${color}`}>
                {fighter && <Image src={fighter.image} alt={fighter.name} width={48} height={48} unoptimized className="size-8 shrink-0 object-contain sm:size-12" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-black sm:text-lg">{room.players[index]?.name}</div>
                  {player.active && (
                    <div role="img" aria-label={`残りストック${player.stocks}`} className="text-lg leading-tight tracking-wider text-amber-300 sm:text-xl">
                      {"★".repeat(player.stocks)}
                    </div>
                  )}
                  <div className="text-xs font-bold text-white/80">残り {3 - player.losses} 体</div>
                </div>
              </div>
            </Fragment>
          );
        })}
      </div>}
    </section>
  </main>;
}
