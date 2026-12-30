"use client";

import { roomRefresh } from "@/lib/room-refresh";

import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { characters } from "@/lib/characters";

type Team = "red" | "blue";
type BoardSize = 3 | 5 | 7;
type MatchStatus = "selecting_players" | "picking" | "in_match" | "resolving" | "waiting_next_match";

type Player = {
  id: string;
  player_name: string;
  is_host: boolean;
  is_leader: boolean;
  team: Team | null;
  discord_avatar_url: string | null;
};

type BoardData = { red: string[]; blue: string[] };

type RoomData = {
  board_size: number | null;
  board_data: unknown;
  match_status: MatchStatus | null;
  active_red_player_ids: unknown;
  active_blue_player_ids: unknown;
};

type MatchResult = {
  id: string;
  winning_team: Team;
  character_id: string;
};

type CharacterPick = {
  id: string;
  player_id: string;
  player_name: string;
  team: Team;
  character_id: string;
  is_ready: boolean;
};

function isBoardSize(value: number | null): value is BoardSize {
  return value === 3 || value === 5 || value === 7;
}

function isBoardData(value: unknown): value is BoardData {
  if (!value || typeof value !== "object") return false;
  const data = value as { red?: unknown; blue?: unknown };
  return Array.isArray(data.red) && Array.isArray(data.blue);
}

function isMatchStatus(value: unknown): value is MatchStatus {
  return (
    value === "selecting_players" ||
    value === "picking" ||
    value === "in_match" ||
    value === "resolving" ||
    value === "waiting_next_match"
  );
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function getCharacter(id: string) {
  return characters.find((character) => character.id === id);
}
function getWinningLines(boardSize: BoardSize) {
  const lines: number[][] = [];

  for (let row = 0; row < boardSize; row += 1) {
    lines.push(
      Array.from({ length: boardSize }, (_, col) => row * boardSize + col)
    );
  }

  for (let col = 0; col < boardSize; col += 1) {
    lines.push(
      Array.from({ length: boardSize }, (_, row) => row * boardSize + col)
    );
  }

  lines.push(
    Array.from({ length: boardSize }, (_, index) => index * boardSize + index)
  );

  lines.push(
    Array.from(
      { length: boardSize },
      (_, index) => index * boardSize + (boardSize - 1 - index)
    )
  );

  return lines;
}

function getBoardProgress(
  ids: string[],
  claimedIds: Set<string>,
  boardSize: BoardSize
) {
  const centerIndex = Math.floor((boardSize * boardSize) / 2);
  const acquiredIndexes = new Set<number>([centerIndex]);

  ids.forEach((id, index) => {
    if (claimedIds.has(id)) acquiredIndexes.add(index);
  });

  const lines = getWinningLines(boardSize);

  const bingoLines = lines.filter((line) =>
    line.every((index) => acquiredIndexes.has(index))
  );

  const reachLines = lines.filter((line) => {
    const remaining = line.filter(
      (index) => !acquiredIndexes.has(index)
    ).length;

    return remaining === 1 || remaining === 2;
  });

  const reachIndexes = new Set<number>();

  reachLines.forEach((line) => {
    line.forEach((index) => {
      if (!acquiredIndexes.has(index)) {
        reachIndexes.add(index);
      }
    });
  });

  return {
    bingoLines,
    reachLines,
    bingoIndexes: new Set(bingoLines.flat()),
    reachIndexes,
  };
}
function getSafeDiscordAvatarUrl(value: string | null): string | null {
  if (!value) return null;

  try {
    const url = new URL(value);

    if (
      url.protocol === "https:" &&
      url.hostname === "cdn.discordapp.com" &&
      !url.port &&
      !url.username &&
      !url.password &&
      /^\/(avatars|embed\/avatars)\//.test(url.pathname)
    ) {
      return url.href;
    }
  } catch {
    return null;
  }

  return null;
}

function PlayerAvatar({
  url,
  size = 24,
}: {
  url: string | null;
  size?: number | string;
}) {
  const safeUrl = getSafeDiscordAvatarUrl(url);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [safeUrl]);

  return safeUrl && !failed ? (
    <img
      src={safeUrl}
      alt="Discordアイコン"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        objectFit: "cover",
        flexShrink: 0,
      }}
    />
  ) : (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        backgroundColor: "#e5e7eb",
        display: "grid",
        placeItems: "center",
        flexShrink: 0,
        fontSize: typeof size === "number" ? size * 0.6 : `calc(${size} * 0.6)`,
      }}
    >
      👤
    </div>
  );
}
export default function StreamPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const roomCode = String(params.roomCode ?? "").toUpperCase();

  const showMembers = searchParams.get("members") !== "0";

  const [players, setPlayers] = useState<Player[]>([]);
  const [boardSize, setBoardSize] = useState<BoardSize>(5);
  const [boardData, setBoardData] = useState<BoardData | null>(null);
  const [matchStatus, setMatchStatus] = useState<MatchStatus>("picking");
  const [activeRedPlayerIds, setActiveRedPlayerIds] = useState<string[]>([]);
  const [activeBluePlayerIds, setActiveBluePlayerIds] = useState<string[]>([]);
  const [matchResults, setMatchResults] = useState<MatchResult[]>([]);
  const [characterPicks, setCharacterPicks] = useState<CharacterPick[]>([]);
  const [loading, setLoading] = useState(true);

  async function loadPlayers() {
    const { data, error } = await supabase
      .from("player")
     .select("id, player_name, is_host, is_leader, team, discord_avatar_url")
      .eq("room_code", roomCode)
      .order("created_at", { ascending: true });
    if (error) return false;
    setPlayers((data ?? []) as Player[]);
  }

  async function loadRoom() {
    const { data, error } = await supabase
      .from("rooms")
      .select("board_size, board_data, match_status, active_red_player_ids, active_blue_player_ids")
      .eq("room_code", roomCode)
      .maybeSingle();

    if (error || !data) return false;
    const room = data as RoomData;

    if (isBoardSize(room.board_size)) setBoardSize(room.board_size);
    setBoardData(isBoardData(room.board_data) ? room.board_data : null);
    if (isMatchStatus(room.match_status)) setMatchStatus(room.match_status);
    setActiveRedPlayerIds(stringArray(room.active_red_player_ids));
    setActiveBluePlayerIds(stringArray(room.active_blue_player_ids));
  }

  async function loadResults() {
    const { data, error } = await supabase
      .from("match_results")
      .select("id, winning_team, character_id")
      .eq("room_code", roomCode)
      .order("created_at", { ascending: true });
    if (error) return false;
    setMatchResults((data ?? []) as MatchResult[]);
  }

  async function loadPicks() {
    const { data, error } = await supabase
      .from("character_picks")
      .select("id, player_id, player_name, team, character_id, is_ready")
      .eq("room_code", roomCode)
      .order("created_at", { ascending: true });
    if (error) return false;
    setCharacterPicks((data ?? []) as CharacterPick[]);
  }

  async function resync() {
    const results = await Promise.all([loadPlayers(), loadRoom(), loadResults(), loadPicks()]);
    return !results.includes(false);
  }

  useEffect(() => {
    if (!roomCode) return;

    const refresh = roomRefresh(resync);
    refresh().finally(() => setLoading(false));

    const channel = supabase
      .channel(`stream-${roomCode}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "player", filter: `room_code=eq.${roomCode}` }, loadPlayers)
      .on("postgres_changes", { event: "*", schema: "public", table: "rooms", filter: `room_code=eq.${roomCode}` }, loadRoom)
      .on("postgres_changes", { event: "*", schema: "public", table: "match_results", filter: `room_code=eq.${roomCode}` }, loadResults)
      .on("postgres_changes", { event: "*", schema: "public", table: "character_picks", filter: `room_code=eq.${roomCode}` }, loadPicks)
      .subscribe();

    const intervalId = window.setInterval(() => void refresh(), 8000);

    return () => {
      window.clearInterval(intervalId);
      supabase.removeChannel(channel);
    };
  }, [roomCode]);

  const redPlayers = useMemo(() => players.filter((p) => p.team === "red"), [players]);
  const bluePlayers = useMemo(() => players.filter((p) => p.team === "blue"), [players]);

  const redClaimed = useMemo(
    () => new Set(matchResults.filter((r) => r.winning_team === "red").map((r) => r.character_id)),
    [matchResults]
  );
  const blueClaimed = useMemo(
    () => new Set(matchResults.filter((r) => r.winning_team === "blue").map((r) => r.character_id)),
    [matchResults]
  );

  const activeIds = useMemo(
    () => new Set([...activeRedPlayerIds, ...activeBluePlayerIds]),
    [activeRedPlayerIds, activeBluePlayerIds]
  );

  const readyPicks = useMemo(
    () => characterPicks.filter((pick) => pick.is_ready && activeIds.has(pick.player_id)),
    [characterPicks, activeIds]
  );

  const redPicks = readyPicks.filter((pick) => pick.team === "red");
  const bluePicks = readyPicks.filter((pick) => pick.team === "blue");

  if (loading) {
    return <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "transparent", color: "white", fontSize: 28, fontWeight: 900 }}>読み込み中...</main>;
  }

  return (
    <main
      style={{
        width: "100vw",
        height: "100vh",
        overflow: "hidden",
        boxSizing: "border-box",
        background: "transparent",
        color: "white",
        fontFamily: "Arial, Helvetica, sans-serif",
      }}
      >
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) min(19vw, 34vh)",
          gridTemplateRows: "min(calc((100vw - min(19vw, 34vh)) * 0.5625), 84vh) minmax(0, 1fr)",
          gap: 0,
          padding: 0,
          boxSizing: "border-box",
        }}
      >
        <style>{`
          @media (max-width: 600px) and (orientation: portrait) {
            .stream-lineup { font-size: 13px !important; }
            .stream-lineup .match-picks { grid-template-columns: 1fr !important; grid-template-rows: 1fr auto 1fr; }
            .stream-lineup .pick-team { grid-template-columns: 1fr !important; }
            .stream-lineup .member-teams { grid-template-columns: 1fr !important; }
          }
        `}</style>
        {/* 左上：OBSでゲーム映像を見せる透明領域 */}
        <div style={{ gridColumn: "1", gridRow: "1", background: "transparent", pointerEvents: "none" }} />

        {/* 右側全体をビンゴ専用にして、2枚を大きく正方形に近づける */}
        <aside
          style={{
            gridColumn: "2",
            gridRow: "1",
            display: "grid",
            gridTemplateRows: "min(19vw, 34vh) min(19vw, 34vh) minmax(0, 1fr)",
            gap: 0,
            minHeight: 0,
          }}
        >
       <StreamBoard team="red" ids={boardData?.red ?? []} boardSize={boardSize} claimed={redClaimed} />
<StreamBoard team="blue" ids={boardData?.blue ?? []} boardSize={boardSize} claimed={blueClaimed} />
          <div
            style={{
              padding: 6,
              borderRadius: 14,
              border: "2px solid rgba(255,255,255,0.2)",
              background: "rgba(8,9,13,0.96)",
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: 4,
              minWidth: 0,
              overflow: "hidden",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 10, opacity: 0.58, fontWeight: 900 }}>TEAM BINGO ONLINE</div>
                <div style={{ fontSize: 16, fontWeight: 1000, whiteSpace: "nowrap" }}>ROOM {roomCode}</div>
              </div>
              <StatusBadge status={matchStatus} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", gap: 5 }}>
              <Score team="red" count={matchResults.filter((r) => r.winning_team === "red").length} />
              <div style={{ fontSize: 10, fontWeight: 1000, opacity: 0.55, textAlign: "center" }}>WINS</div>
              <Score team="blue" count={matchResults.filter((r) => r.winning_team === "blue").length} />
            </div>
          </div>
</aside>

        {/* 下段は左側だけ。対戦カード＋メンバー、ROOM/勝敗 */}
        <section
          style={{
            gridColumn: "1 / -1",
            gridRow: "2",
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr)",
            gap: 0,
            minHeight: 0,
          }}
        >
          <div className="stream-lineup"
            style={{
              minWidth: 0,
              padding: 5,
              borderRadius: 14,
              border: "2px solid rgba(255,255,255,0.2)",
              background: "rgba(8,9,13,0.96)",
              display: "grid",
              gridTemplateRows: showMembers ? "minmax(0, 1fr) auto" : "1fr",
              gap: 4,
              alignItems: "stretch",
              fontSize: "min(1vw, 1.8vh)",
              overflow: "hidden",
            }}
          >
            <OverlayMatchInfo
              status={matchStatus}
              redPicks={redPicks}
              bluePicks={bluePicks}
              activeRed={redPlayers.filter((p) => activeRedPlayerIds.includes(p.id))}
              activeBlue={bluePlayers.filter((p) => activeBluePlayerIds.includes(p.id))}
            />

            {showMembers && (
              <div className="member-teams" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, minWidth: 0 }}>
                <CompactMembers team="red" players={redPlayers} activeIds={activeIds} />
                <CompactMembers team="blue" players={bluePlayers} activeIds={activeIds} />
              </div>
            )}
          </div>


        </section>
      </div>
    </main>
  );
}

function OverlayMatchInfo({
  status,
  redPicks,
  bluePicks,
  activeRed,
  activeBlue,
}: {
  status: MatchStatus;
  redPicks: CharacterPick[];
  bluePicks: CharacterPick[];
  activeRed: Player[];
  activeBlue: Player[];
}) {
  const renderActivePlayers = (players: Player[]) =>
  players.length ? (
    players.map((player, index) => (
      <span
        key={player.id}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          minWidth: 0,
        }}
      >
        {index > 0 && <span>＆</span>}
       <PlayerAvatar url={player.discord_avatar_url} size="2em" />
        <span
          style={{
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {player.player_name}
        </span>
      </span>
    ))
  ) : (
    "選択待ち"
  );

  if (status !== "in_match") {
    const title =
      status === "selecting_players"
        ? "NEXT PLAYERS"
        : status === "picking"
          ? "CHARACTER SELECT"
          : "RESULT";

    return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 12, alignItems: "stretch", height: "100%" }}>
       <div style={{ minWidth: 0, padding: "10px 12px", borderRadius: 12, border: "2px solid #ff5252", textAlign: "center", display: "flex", flexDirection: "column", justifyContent: "center" }}>
          <div style={{ color: "#ff5252", fontSize: "1.15em", fontWeight: 1000 }}>RED TEAM</div>
         <div
  style={{
    marginTop: 4,
    fontSize: "1.55em",
    fontWeight: 1000,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minWidth: 0,
    overflow: "hidden",
  }}
>
  {renderActivePlayers(activeRed)}
</div>
        </div>
       <div style={{ minWidth: 100, textAlign: "center", alignSelf: "center" }}>
          <div style={{ fontSize: 12, opacity: 0.62, fontWeight: 1000 }}>{title}</div>
          <div style={{ fontSize: 28, fontWeight: 1000, fontStyle: "italic" }}>VS</div>
        </div>
       <div style={{ minWidth: 0, padding: "10px 12px", borderRadius: 12, border: "2px solid #448aff", textAlign: "center", display: "flex", flexDirection: "column", justifyContent: "center" }}>
          <div style={{ color: "#448aff", fontSize: "1.15em", fontWeight: 1000 }}>BLUE TEAM</div>
        <div
  style={{
    marginTop: 4,
    fontSize: "1.55em",
    fontWeight: 1000,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minWidth: 0,
    overflow: "hidden",
  }}
>
  {renderActivePlayers(activeBlue)}
</div>
        </div>
      </div>
    );
  }

  return (
    <div className="match-picks" style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: "0.5em", alignItems: "stretch", minHeight: 0 }}>
      <OverlayPickSide team="red" picks={redPicks} players={activeRed} />
      <div style={{ alignSelf: "center", fontSize: "2em", fontWeight: 1000, fontStyle: "italic" }}>VS</div>
     <OverlayPickSide team="blue" picks={bluePicks} players={activeBlue} />
    </div>
  );
}

function OverlayPickSide({
  team,
  picks,
  players,
}: {
  team: Team;
  picks: CharacterPick[];
  players: Player[];
}) {
  const color = team === "red" ? "#ff5252" : "#448aff";

  return (
    <div className="pick-team" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, minWidth: 0 }}>
      {[0, 1].map((index) => {
        const pick = picks[index];
        const character = pick ? getCharacter(pick.character_id) : null;

        return (
          <div
            key={index}
            style={{
              minWidth: 0,
              minHeight: 0,
              padding: "0.25em 0.45em",
              borderRadius: 10,
              border: `2px solid ${color}`,
              background: "rgba(255,255,255,0.06)",
              display: "flex",
              alignItems: "center",
              gap: "0.4em",
              boxSizing: "border-box",
            }}
          >
            <div style={{ width: "min(4.3em, 24%)", aspectRatio: "1", flexShrink: 0, display: "grid", placeItems: "center" }}>
              {character ? (
                <img src={character.image} alt={character.name} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
              ) : (
                <span style={{ fontSize: 26, opacity: 0.3 }}>?</span>
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: "1.15em", fontWeight: 1000, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {character?.name ?? "WAIT"}
              </div>
              <div
  style={{
    fontSize: "1.4em",
    color: "white",
    fontWeight: 900,
    display: "flex",
    alignItems: "center",
    gap: 4,
    minWidth: 0,
  }}
>
  {pick && (
    <PlayerAvatar
      url={players.find((p) => p.id === pick.player_id)?.discord_avatar_url ?? null}
      size="1.35em"
    />
  )}
  <span style={{ minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
    {pick?.player_name ?? ""}
  </span>
</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function StatusBadge({ status }: { status: MatchStatus }) {
   const label =
    status === "selecting_players"
      ? "対戦者選択中"
      : status === "picking"
        ? "キャラクター選択中"
        : status === "in_match"
          ? "試合中"
          : status === "waiting_next_match"
            ? "次の試合待ち"
            : "結果反映中";

  return (
       <div style={{ padding: "5px 8px", borderRadius: 999, background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.2)", fontSize: 12, fontWeight: 1000, whiteSpace: "nowrap" }}>
      {label}
    </div>
  );
}

function MatchArea({
  status,
  redPicks,
  bluePicks,
  activeRed,
  activeBlue,
}: {
  status: MatchStatus;
  redPicks: CharacterPick[];
  bluePicks: CharacterPick[];
  activeRed: Player[];
  activeBlue: Player[];
}) {
  if (status !== "in_match") {
    const title =
      status === "selecting_players"
        ? "NEXT PLAYERS"
        : status === "picking"
          ? "CHARACTER SELECT"
          : "RESULT";

    return (
      <div style={{ width: "100%", textAlign: "center" }}>
        <div style={{ fontSize: "clamp(46px, 5vw, 86px)", fontWeight: 1000, fontStyle: "italic", letterSpacing: 3 }}>{title}</div>
        <div style={{ marginTop: 28, display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 20, alignItems: "center" }}>
          <ActiveNames team="red" players={activeRed} />
          <div style={{ fontSize: 42, fontWeight: 1000, opacity: 0.55 }}>VS</div>
          <ActiveNames team="blue" players={activeBlue} />
        </div>
      </div>
    );
  }

  return (
    <div style={{ width: "100%", textAlign: "center" }}>
      <div style={{ fontSize: "clamp(38px, 4vw, 68px)", fontWeight: 1000, fontStyle: "italic", marginBottom: 28 }}>🔥 FIGHT! 🔥</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 20, alignItems: "center" }}>
        <PickSide team="red" picks={redPicks} />
        <div style={{ fontSize: "clamp(48px, 5vw, 92px)", fontWeight: 1000, fontStyle: "italic", textShadow: "0 5px 18px rgba(0,0,0,0.5)" }}>VS</div>
        <PickSide team="blue" picks={bluePicks} />
      </div>
    </div>
  );
}

function ActiveNames({ team, players }: { team: Team; players: Player[] }) {
  const color = team === "red" ? "#ff6b6b" : "#64a7ff";
  return (
    <div style={{ padding: 20, borderRadius: 18, border: `3px solid ${color}`, background: "rgba(255,255,255,0.06)" }}>
      <div style={{ color, fontSize: 14, fontWeight: 1000 }}>{team === "red" ? "RED TEAM" : "BLUE TEAM"}</div>
      <div style={{ marginTop: 12, fontSize: 28, fontWeight: 1000 }}>
        {players.length ? players.map((p) => p.player_name).join(" ＆ ") : "選択待ち"}
      </div>
    </div>
  );
}

function PickSide({ team, picks }: { team: Team; picks: CharacterPick[] }) {
  const color = team === "red" ? "#ff5252" : "#448aff";
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 14 }}>
      {[0, 1].map((index) => {
        const pick = picks[index];
        const character = pick ? getCharacter(pick.character_id) : null;
        return (
          <div key={index} style={{ padding: 14, borderRadius: 18, border: `4px solid ${color}`, background: "rgba(255,255,255,0.08)", minWidth: 0 }}>
            <div style={{ aspectRatio: "1 / 1", display: "grid", placeItems: "center" }}>
              {character ? (
                <img src={character.image} alt={character.name} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
              ) : (
                <div style={{ fontSize: 60, opacity: 0.25 }}>?</div>
              )}
            </div>
            <div style={{ marginTop: 8, fontSize: 22, fontWeight: 1000, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {character?.name ?? "WAIT"}
            </div>
            <div style={{ marginTop: 4, fontSize: 15, opacity: 0.72, fontWeight: 800 }}>{pick?.player_name ?? ""}</div>
          </div>
        );
      })}
    </div>
  );
}

function Score({ team, count }: { team: Team; count: number }) {
  const color = team === "red" ? "#ff5252" : "#448aff";
  return (
       <div style={{ padding: "4px 6px", borderRadius: 8, border: `2px solid ${color}`, background: "rgba(255,255,255,0.06)", textAlign: "center", whiteSpace: "nowrap" }}>
      <span style={{ color, fontSize: 16, fontWeight: 1000 }}>{team === "red" ? "RED" : "BLUE"}</span>
      <span style={{ marginLeft: 5, fontSize: 20, fontWeight: 1000 }}>{count}</span>
    </div>
  );
}

function StreamBoard({
  team,
  ids,
  boardSize,
  claimed,
}: {
  team: Team;
  ids: string[];
  boardSize: BoardSize;
  claimed: Set<string>;
}) {
  const color = team === "red" ? "#ff5252" : "#448aff";
  const centerIndex = Math.floor((boardSize * boardSize) / 2);
const progress = getBoardProgress(ids, claimed, boardSize);

  return (
    <section style={{ padding: 4, boxSizing: "border-box", borderRadius: 8, border: `2px solid ${color}`, background: "rgba(8,9,13,0.96)", minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      {!ids.length ? (
        <div style={{ height: "100%", display: "grid", placeItems: "center", opacity: 0.5, fontWeight: 900 }}>盤面生成待ち</div>
      ) : (
        <div style={{ width: "100%", height: "100%", minHeight: 0, margin: "0 auto", display: "grid", gridTemplateColumns: `repeat(${boardSize}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${boardSize}, minmax(0, 1fr))`, gap: 3 }}>
          {ids.map((id, index) => {
            const character = getCharacter(id);
            const acquired = index === centerIndex || claimed.has(id);
            const isBingo = progress.bingoIndexes.has(index);
const isReach = progress.reachIndexes.has(index);
            return (
              <div
                key={`${id}-${index}`}
                style={{
                  position: "relative",
                  minWidth: 0,
                  minHeight: 0,
                  boxSizing: "border-box",
                  borderRadius: 6,
                  overflow: "hidden",
                  border: isBingo
  ? `5px solid ${team === "red" ? "#8b0000" : "#003b8f"}`
  : isReach
    ? "4px solid #ffd400"
   : acquired ? `3px solid ${color}` : "1px solid rgba(255,255,255,0.2)",
                 background: acquired ? color : "rgba(255,255,255,0.07)",
                }}
              >
               {character && (
  <img
    src={character.image}
    alt={character.name}
    style={{
      width: "100%",
      height: "100%",
      objectFit: "contain",
   opacity: acquired ? 1 : 0.72,
    }}
  />
)}

        {isReach && !isBingo && (
  <div
    style={{
      position: "absolute",
      inset: 2,
      border: "2px solid rgba(255,232,74,0.95)",
      borderRadius: 6,
      background:
        "radial-gradient(circle at center, rgba(255,255,255,0.34) 0%, rgba(255,255,255,0.10) 48%, rgba(255,255,255,0) 76%)",
      pointerEvents: "none",
    }}
  />
)}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}


function CompactMembers({
  team,
  players,
  activeIds,
}: {
  team: Team;
  players: Player[];
  activeIds: Set<string>;
}) {
  const color = team === "red" ? "#ff5252" : "#448aff";

  return (
    <div
      style={{
        minWidth: 0,
        padding: "5px 7px",
        borderRadius: 9,
        border: `1px solid ${color}`,
        background: "rgba(255,255,255,0.035)",
        display: "flex",
        alignItems: "center",
        gap: 6,
        overflow: "hidden",
      }}
    >
      <div style={{ color, fontSize: "1.05em", fontWeight: 1000, whiteSpace: "nowrap" }}>
        {team === "red" ? "🔴 RED" : "🔵 BLUE"}
      </div>
      <div style={{ display: "flex", gap: 5, minWidth: 0, overflow: "hidden" }}>
        {players.map((player) => (
          <div
  key={player.id}
  style={{
    padding: "3px 6px",
    borderRadius: 999,
    background: activeIds.has(player.id) ? color : "rgba(255,255,255,0.1)",
    color: activeIds.has(player.id) ? "white" : "rgba(255,255,255,0.72)",
    fontSize: "1.05em",
    fontWeight: 900,
    whiteSpace: "nowrap",
    display: "flex",
    alignItems: "center",
    gap: 4,
    minWidth: 0,
  }}
>
  <PlayerAvatar url={player.discord_avatar_url} size="1.5em" />

  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
    {player.player_name}
    {player.is_leader ? " ⭐" : ""}
    {player.is_host ? " 👑" : ""}
  </span>
</div>
        ))}
      </div>
    </div>
  );
}

function MemberBar({
  team,
  players,
  activeIds,
}: {
  team: Team;
  players: Player[];
  activeIds: Set<string>;
}) {
  const color = team === "red" ? "#ff5252" : "#448aff";
  return (
    <div style={{ padding: "14px 18px", borderRadius: 18, border: `2px solid ${color}`, background: "rgba(10,10,14,0.92)" }}>
      <div style={{ color, fontWeight: 1000, fontSize: 20, marginBottom: 10 }}>{team === "red" ? "🔴 RED TEAM" : "🔵 BLUE TEAM"}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 9 }}>
        {players.map((player) => (
          <div
            key={player.id}
            style={{
              padding: "8px 12px",
              borderRadius: 999,
              background: activeIds.has(player.id) ? color : "rgba(255,255,255,0.1)",
              color: activeIds.has(player.id) ? "white" : "rgba(255,255,255,0.72)",
              fontWeight: 900,
            }}
          >
            {player.player_name}
            {player.is_leader ? " ⭐" : ""}
            {player.is_host ? " 👑" : ""}
          </div>
        ))}
      </div>
    </div>
  );
}
