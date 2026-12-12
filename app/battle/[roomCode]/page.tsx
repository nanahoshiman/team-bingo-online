"use client";

import Link from "next/link";

import { characters } from "@/lib/characters";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type Player = {
  id: string;
  player_name: string;
  is_host: boolean;
};

export default function BattleLobbyPage() {
  const params = useParams();
  const router = useRouter();

  const roomCode = String(params.roomCode ?? "").toUpperCase();

  const [players, setPlayers] = useState<Player[]>([]);
  const [myPlayerId, setMyPlayerId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isStarting, setIsStarting] = useState(false);

  const [isWaiting, setIsWaiting] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");

  async function copyRoomCode() {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopyStatus("ルームコードをコピーしました。");
    } catch {
      setCopyStatus("ルームコードをコピーできませんでした。");
    }
  }


  const me =
    players.find((player) => player.id === myPlayerId) ?? null;

  const isHost = me?.is_host ?? false;

  async function loadPlayers() {
    const { data, error } = await supabase
      .from("player")
      .select("id, player_name, is_host")
      .eq("room_code", roomCode)
      .order("is_host", { ascending: false });

    if (error) {
      console.error(error);
      return;
    }

    setPlayers(data ?? []);
  }

 useEffect(() => {
  const storedPlayerId =
    sessionStorage.getItem("roomCode") === roomCode
      ? sessionStorage.getItem("playerId")
      : localStorage.getItem("roomCode") === roomCode
        ? localStorage.getItem("playerId") : null;

  setMyPlayerId(storedPlayerId);

  async function initialize() {
    const { data: room, error: roomError } =
      await supabase
        .from("rooms")
        .select(
          "room_code, status, game_mode"
        )
        .eq("room_code", roomCode)
        .maybeSingle();

    if (roomError || !room) {
      console.error(
        "全員乱闘ルーム取得エラー:",
        roomError
      );

      alert("部屋が見つかりません。");
      return;
    }

    if (
      room.game_mode !== "all_battle"
    ) {
      alert(
        "この部屋は全員乱闘用ではありません。"
      );

      router.push("/");
      return;
    }

    // すでにゲーム開始済みなら、
    // ロビーを経由せずゲーム画面へ移動
    if (room.status === "playing") {
      router.push(
        `/battle/${roomCode}/game`
      );
      return;
    }

    setIsWaiting(room.status === "waiting");
    await loadPlayers();
    setIsLoading(false);
  }

  void initialize();

  // プレイヤー参加・退出の監視
  const playerChannel = supabase
    .channel(
      `battle-lobby-players-${roomCode}`
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "player",
        filter: `room_code=eq.${roomCode}`,
      },
      () => {
        void loadPlayers();
      }
    )
    .subscribe();

  // ホストがゲーム開始したかを監視
  const roomChannel = supabase
    .channel(
      `battle-lobby-room-${roomCode}`
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "rooms",
        filter: `room_code=eq.${roomCode}`,
      },
      (payload) => {
        const nextRoom = payload.new as {
          status?: string;
          game_mode?: string;
        };

        if (
          nextRoom.status === "playing" &&
          nextRoom.game_mode ===
            "all_battle"
        ) {
          router.push(
            `/battle/${roomCode}/game`
          );
        }
      }
    )
    .subscribe();

  // A deleted seat may not arrive through a room-filtered Realtime feed.
  const poll = window.setInterval(() => {
    if (document.visibilityState === "visible") void loadPlayers();
  }, 4500);

  return () => {
    window.clearInterval(poll);
    void supabase.removeChannel(
      playerChannel
    );

    void supabase.removeChannel(
      roomChannel
    );
  };
}, [roomCode, router]);

  async function leaveRoom() {
    if (!isWaiting || !me || isLeaving || isStarting) return;
    if (!window.confirm("ルームから退出しますか？")) return;

    setIsLeaving(true);
    setLeaveError("");
    try {
      const { error } = await supabase.rpc("leave_all_battle_lobby", {
        p_room_code: roomCode,
        p_player_id: me.id,
      });
      if (error) throw error;
      for (const storage of [sessionStorage, localStorage]) {
        if (storage.getItem("playerId") !== me.id) continue;
        storage.removeItem("playerId");
        storage.removeItem("roomCode");
        storage.removeItem("gameMode");
      }
      router.replace("/");
    } catch {
      setLeaveError("ルームから退出できませんでした。対戦が始まっていないか確認して、もう一度お試しください。");
      setIsLeaving(false);
    }
  }

  async function startGame() {
  if (!isHost || !isWaiting || isStarting || isLeaving) return;

  if (players.length !== 2) {
    alert("2人揃ってからゲームを開始してください。");
    return;
  }

  if (characters.length < 2) {
    alert("抽選できるキャラクターが足りません。");
    return;
  }

  setIsStarting(true);

  try {
    const shuffled = [...characters].sort(
      () => Math.random() - 0.5
    );

    const player1Character = shuffled[0].id;
    const player2Character = shuffled[1].id;

    if (!myPlayerId) {
  alert("プレイヤー情報を確認できませんでした。");
  return;
}

const { error: startError } = await supabase.rpc(
  "start_all_battle_game",
  {
    p_room_code: roomCode,
    p_player_id: myPlayerId,
    p_player1_character: player1Character,
    p_player2_character: player2Character,
  }
);

if (startError) {
  console.error("全員乱闘開始エラー:", startError);
  alert("ゲームの開始に失敗しました。");
  return;
}
       

    router.push(`/battle/${roomCode}/game`);
  } finally {
    setIsStarting(false);
  }
}
   
  if (isLoading) {
    return (
      <main
        style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background:
            "linear-gradient(180deg, #fff8f2 0%, #f4f4f6 100%)",
          fontWeight: 900,
        }}
      >
        読み込み中...
      </main>
    );
  }

  return (
    <main
      style={{
        minHeight: "100vh",
        padding: 20,
        background:
          "linear-gradient(180deg, #fff8f2 0%, #f4f4f6 100%)",
        color: "#222",
      }}
    >
      <section
        style={{
          width: "100%",
          maxWidth: 620,
          boxSizing: "border-box",
          margin: "0 auto",
          padding: "28px 24px",
          borderRadius: 22,
          backgroundColor: "white",
          boxShadow: "0 12px 32px rgba(0,0,0,0.12)",
        }}
      >
        <div style={{ textAlign: "center" }}>
          <div
            style={{
              color: "#e65100",
              fontSize: 14,
              fontWeight: 1000,
              letterSpacing: 2,
            }}
          >
            ALL BATTLE
          </div>

          <h1
            style={{
              margin: "6px 0 0",
              fontSize: "clamp(28px, 8vw, 42px)",
            }}
          >
            <Link href="/" title="ホーム画面へ戻る">⚔️ 全員乱闘</Link>
          </h1>

          <div
            style={{
              marginTop: 8,
              color: "#666",
              fontWeight: 800,
            }}
          >
            2人専用・1 VS 1
          </div>
        </div>

        <button
          type="button"
          onClick={() => void copyRoomCode()}
          aria-label={`ルームコード ${roomCode} をコピー`}
          style={{
            display: "block",
            width: "100%",
            cursor: "pointer",
            marginTop: 26,
            padding: 18,
            borderRadius: 16,
            backgroundColor: "#fff3e0",
            border: "1px solid #f1c89a",
            textAlign: "center",
          }}
        >
          <span
            style={{
              color: "#777",
              fontSize: 13,
              fontWeight: 900,
            }}
          >
            ルームコード
          </span>

          <span
            style={{
              marginTop: 3,
              color: "#bf360c",
              fontSize: "clamp(30px, 10vw, 44px)",
              fontWeight: 1000,
              display: "block",
              letterSpacing: 4,
            }}
          >
            {roomCode}
          </span>

        </button>
        <div role="status" style={{ color: "#575757", fontSize: 13, textAlign: "center" }}>{copyStatus}</div>

        <div style={{ marginTop: 28 }}>
          <div
            style={{
              marginBottom: 12,
              fontSize: 18,
              fontWeight: 1000,
            }}
          >
            プレイヤー
            <span
              style={{
                marginLeft: 8,
                color: "#777",
                fontSize: 14,
              }}
            >
              {players.length} / 2
            </span>
          </div>

          <div
            style={{
              display: "grid",
              gap: 12,
            }}
          >
            {[0, 1].map((index) => {
              const player = players[index];

              if (!player) {
                return (
                  <div
                    key={index}
                    style={{
                      minHeight: 72,
                      display: "grid",
                      placeItems: "center",
                      border: "2px dashed #ccc",
                      borderRadius: 14,
                      color: "#999",
                      fontWeight: 900,
                    }}
                  >
                    対戦相手を待っています...
                  </div>
                );
              }

              return (
                <div
                  key={player.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "16px 18px",
                    border:
                      player.id === myPlayerId
                        ? "3px solid #e65100"
                        : "2px solid #ddd",
                    borderRadius: 14,
                    backgroundColor:
                      player.id === myPlayerId
                        ? "#fff3e0"
                        : "#fafafa",
                  }}
                >
                  <div
                    style={{
                      minWidth: 0,
                      fontSize: 18,
                      fontWeight: 1000,
                      overflowWrap: "anywhere",
                    }}
                  >
                    {player.player_name}
                  </div>

                  <div
                    style={{
                      display: "flex",
                      gap: 6,
                      flexShrink: 0,
                    }}
                  >
                    {player.is_host && (
                      <span
                        style={{
                          padding: "5px 8px",
                          borderRadius: 999,
                          backgroundColor: "#6a1b9a",
                          color: "white",
                          fontSize: 12,
                          fontWeight: 1000,
                        }}
                      >
                        HOST
                      </span>
                    )}

                    {player.id === myPlayerId && (
                      <span
                        style={{
                          padding: "5px 8px",
                          borderRadius: 999,
                          backgroundColor: "#e65100",
                          color: "white",
                          fontSize: 12,
                          fontWeight: 1000,
                        }}
                      >
                        YOU
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {isHost ? (
          <button
            type="button"
            onClick={startGame}
            disabled={players.length !== 2 || !isWaiting || isStarting || isLeaving}
            style={{
              width: "100%",
              marginTop: 28,
              padding: "17px 20px",
              border: "none",
              borderRadius: 13,
              backgroundColor:
                players.length === 2 ? "#e65100" : "#bbb",
              color: "white",
              fontSize: 18,
              fontWeight: 1000,
              cursor:
                players.length === 2 && !isStarting
                  ? "pointer"
                  : "default",
              opacity: isStarting ? 0.7 : 1,
            }}
          >
            {isStarting
              ? "ゲーム開始中..."
              : players.length === 2
                ? "⚔️ ゲーム開始"
                : "対戦相手を待っています"}
          </button>
        ) : (
          <div
            style={{
              marginTop: 28,
              padding: 16,
              borderRadius: 13,
              backgroundColor: "#f3f3f3",
              textAlign: "center",
              color: "#666",
              fontWeight: 900,
            }}
          >
            ホストのゲーム開始を待っています
          </div>
        )}
        {isWaiting && me && <>
          <button type="button" onClick={() => void leaveRoom()} disabled={isStarting || isLeaving}
            style={{
              display: "block", width: "100%", marginTop: 14, padding: 12,
              border: "1px solid #d32f2f", borderRadius: 12, color: "#b91c1c",
              textAlign: "center", fontWeight: 900, opacity: isStarting || isLeaving ? .5 : 1,
            }}>
            {isLeaving ? "退出中…" : "🚪 ルームから退出"}
          </button>
          {leaveError && <p role="alert" style={{ color: "#b91c1c", marginTop: 8 }}>{leaveError}</p>}
        </>}
      </section>
    </main>
  );
}
