"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { characters } from "@/lib/characters";
import { supabase } from "@/lib/supabase";

const codePattern = /^[A-HJ-NP-Z2-9]{6}$/;
type Fighter = { name: string; characterId?: string | null; score?: number; won?: boolean };
type View = { label: string; fighters?: [Fighter, Fighter] };

export default function AllBattleStreamPage() {
  const { roomCode } = useParams<{ roomCode: string }>();
  return <Overlay key={roomCode} roomCode={roomCode.toUpperCase()} />;
}

function Overlay({ roomCode }: { roomCode: string }) {
  const valid = codePattern.test(roomCode);
  const [view, setView] = useState<View>({ label: "読み込み中" });

  useEffect(() => {
    if (!valid) return;
    const request = new AbortController();
    let delay = 4000;
    let timer: ReturnType<typeof setTimeout>;
    const { signal } = request;
    async function sync() {
      try {
        const { data: room, error: roomError } = await supabase.from("rooms").select("game_mode,status")
          .eq("room_code", roomCode).abortSignal(signal).maybeSingle();
        if (roomError) throw roomError;
        if (signal.aborted) return;
        if (room?.game_mode !== "all_battle" || !["waiting", "playing"].includes(room.status)) {
          setView({ label: "配信待機中" });
          return;
        }
        const { data: players, error: playerError } = await supabase.from("player").select("id,player_name")
          .eq("room_code", roomCode).order("is_host", { ascending: false }).order("created_at").limit(2).abortSignal(signal);
        if (playerError) throw playerError;
        if (signal.aborted) return;
        const waiting = (seat: number): Fighter => ({ name: players?.[seat]?.player_name ?? "参加待ち" });
        if (room.status === "waiting") {
          delay = 4000;
          setView({ label: "対戦開始待ち", fighters: [waiting(0), waiting(1)] });
          return;
        }
        const { data: game, error: gameError } = await supabase.from("battle_games")
          .select("player1_id,player2_id,player1_score,player2_score,current_player1_character,current_player2_character,battle_status,winner_player_id,round_number")
          .eq("room_code", roomCode).abortSignal(signal).maybeSingle();
        if (gameError) throw gameError;
        delay = 4000;
        if (signal.aborted) return;
        if (!game) {
          setView({ label: "対戦開始待ち", fighters: [waiting(0), waiting(1)] });
          return;
        }
        const names = new Map((players ?? []).map(player => [player.id, player.player_name]));
        const finished = game.battle_status === "finished";
        setView({
          label: finished ? "対戦終了" : `第${game.round_number}戦`,
          fighters: [
            { name: names.get(game.player1_id) ?? "プレイヤー1", characterId: game.current_player1_character, score: game.player1_score, won: finished && game.winner_player_id === game.player1_id },
            { name: names.get(game.player2_id) ?? "プレイヤー2", characterId: game.current_player2_character, score: game.player2_score, won: finished && game.winner_player_id === game.player2_id },
          ],
        });
      } catch {
        delay = Math.min(60000, delay * 2);
        if (!signal.aborted) setView({ label: "接続を再確認中" });
      } finally {
        if (!signal.aborted) timer = setTimeout(sync, delay);
      }
    }
    void sync();
    return () => { request.abort(); clearTimeout(timer); };
  }, [roomCode, valid]);

  return (
    <main className="fixed inset-0 flex items-start justify-start overflow-hidden bg-transparent p-2 text-white sm:p-4" aria-label="全員乱闘の配信画面">
      <style>{'html, body { background: transparent !important; overflow: hidden; }'}</style>
      <section className="zoom-[1.1] w-full max-w-[28rem] min-w-0 rounded-xl border border-white/25 bg-slate-950/95 p-2 shadow-lg sm:p-3">
        <div className="mb-1 flex justify-between gap-2 text-xs font-bold text-orange-200 sm:text-sm" role="status">
          <span>⚔️ 全員乱闘</span><span>{valid ? view.label : "配信待機中"}</span>
        </div>
        {view.fighters && <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 sm:gap-2">
          <Card fighter={view.fighters[0]} seat={0} />
          <div className="flex items-center gap-1 sm:gap-1.5">
            <Score fighter={view.fighters[0]} color="border-rose-400/70 bg-rose-950" />
            <span className="text-xs font-black text-white/70">VS</span>
            <Score fighter={view.fighters[1]} color="border-sky-400/70 bg-sky-950" />
          </div>
          <Card fighter={view.fighters[1]} seat={1} />
        </div>}
      </section>
    </main>
  );
}

function Score({ fighter, color }: { fighter: Fighter; color: string }) {
  if (fighter.score === undefined) return null;
  return (
    <span
      className={`min-w-7 rounded-md border px-1 py-0.5 text-center text-xl font-black tabular-nums sm:min-w-9 sm:text-3xl ${color}`}
      aria-label={`${fighter.name} ${fighter.score}勝`}
    >
      {fighter.score}
    </span>
  );
}

function Card({ fighter, seat }: { fighter: Fighter; seat: 0 | 1 }) {
  const character = characters.find(({ id }) => id === fighter.characterId);
  const color = seat === 0 ? "border-rose-400/70 bg-rose-950/75" : "border-sky-400/70 bg-sky-950/75";
  return <div className={`flex min-w-0 items-center gap-1 rounded-lg border px-1 sm:gap-1.5 sm:px-1.5 py-1.5 ${color}`}>
    {character && <Image src={character.image} alt="" width={44} height={44} unoptimized className="size-7 shrink-0 object-contain sm:size-11" />}
    <div className="min-w-0 flex-1">
      <div className="truncate text-sm font-black sm:text-xl" title={fighter.name}>{fighter.name}</div>
      {character && <div className="truncate text-xs text-white/80">{character.name}</div>}
      {fighter.won && <div className="text-xs font-black text-amber-300">勝利</div>}
    </div>
  </div>;
}
