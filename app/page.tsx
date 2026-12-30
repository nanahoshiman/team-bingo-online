"use client";

import { useRouter } from "next/navigation";

import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";

import { supabase } from "@/lib/supabase";
import { requestTokuomaRoom } from "./tokuoma/member-client";

const TEAM_BINGO_MAX_PLAYERS = 8;

const ALL_BATTLE_MAX_PLAYERS = 2;

const SAVED_PLAYER_NAME_KEY = "teamBingoPlayerName";

const HIDE_ROOM_NOTICE_KEY = "teamBingoHideRoomNoticeV1";

const discordSetupActionStyle = {
  display: "inline-block",
  maxWidth: "100%",
  padding: "10px 0",
  color: "#434cb8",
  fontWeight: 700,
  lineHeight: 1.5,
  textDecoration: "underline",
  textUnderlineOffset: "0.15em",
  textAlign: "start",
} as const;

async function waitForAuth<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("session")), 12000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

type DiscordTarget = { id: string; guildName: string; channelName: string; canRemove: boolean };

type GameMode = "team-bingo" | "all-battle" | "tokuoma";

function generateRoomCode() {

  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  let result = "";

  for (let i = 0; i < 6; i += 1) {

    result += chars[Math.floor(Math.random() * chars.length)];

  }

  return result;

}

export default function Home() {

  const router = useRouter();

  const [roomCode, setRoomCode] = useState("");
  const [discordUser, setDiscordUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const [playerName, setPlayerName] = useState("");

  const creating = useRef(false);
  const [targetError, setTargetError] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const [isJoining, setIsJoining] = useState(false);

  const [showJoinForm, setShowJoinForm] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);

  const [showCreateNotice, setShowCreateNotice] = useState(false);

   const [skipCreateNotice, setSkipCreateNotice] = useState(false);

  const [discordNotifyTarget, setDiscordNotifyTarget] = useState("none");
  const [customTargets, setCustomTargets] = useState<DiscordTarget[]>([]);
  const [customEnabled, setCustomEnabled] = useState(false);
  const [botInstallUrl, setBotInstallUrl] = useState<string | null>(null);
  const [targetBusy, setTargetBusy] = useState(false);
  const [targetMessage, setTargetMessage] = useState("");
  const [targetRefresh, setTargetRefresh] = useState(0);
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("discordTarget");
    if (!result) return;
    const messages: Record<string, string> = {
      saved: "Discord通知先を追加しました。",
      exists: "このチャンネルは登録済みです。",
      cancelled: "通知先の登録を中止しました。",
      bot: "通知先を確認できません。先に通知Botをサーバーに追加し、そのチャンネルを閲覧できるか確認してください。",
    };
    setTargetMessage(messages[result] ?? "Discord通知先を登録できませんでした。もう一度お試しください。");
    url.searchParams.delete("discordTarget");
    window.history.replaceState(window.history.state, "", url);
  }, []);
  const discordId = discordUser?.id;
  useEffect(() => {
    setCustomTargets([]);
    setCustomEnabled(false);
    setDiscordNotifyTarget("none");
    setTargetError("");
  }, [discordId]);

  useEffect(() => {
    if (!discordId) return;
    setTargetError("");
    const controller = new AbortController();
    async function loadTargets() {
      try {
        const {data: {session}} = await waitForAuth(supabase.auth.getSession());
        if (controller.signal.aborted) return;
        if (!session) throw new Error("session");
        const response = await fetch("/api/discord/webhook/targets", {
          headers: {Authorization: "Bearer " + session.access_token}, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        });
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(String(response.status));
        const data = await response.json() as {enabled:boolean; targets:DiscordTarget[]; installUrl?:string | null};
        if (controller.signal.aborted) return;
        if (controller.signal.aborted) return;
        setCustomEnabled(data.enabled);
        setBotInstallUrl(data.installUrl ?? null);
        setCustomTargets(data.targets);
        setDiscordNotifyTarget(value => value !== "channel1" && !data.targets.some(target => target.id === value) ? "none" : value);
      } catch (error) {
        if (controller.signal.aborted) return;
        setTargetError(error instanceof Error && ["401", "session"].includes(error.message)
          ? "Discordのログイン状態を確認できませんでした。"
          : "登録済みの通知先を読み込めませんでした。");
      }
    }
    void loadTargets();
    return () => controller.abort();
  }, [discordId, targetRefresh]);

  async function changeDiscordTarget(id?: string) {
    setTargetBusy(true);
    setTargetMessage("");
    try {
      const {data: {session}} = await waitForAuth(supabase.auth.getSession());
      if (!session) throw new Error();
      const response = await fetch(
        id ? "/api/discord/webhook/targets?id=" + encodeURIComponent(id) : "/api/discord/webhook/start",
        {method:id ? "DELETE" : "POST", headers:{Authorization:"Bearer " + session.access_token}},
      );
      if (!response.ok) throw new Error();
      if (!id) {
        const url = new URL((await response.json()).url);
        if (url.origin !== "https://discord.com" || url.pathname !== "/oauth2/authorize") throw new Error();
        window.location.assign(url.href);
      } else {
        setTargetRefresh(prev => prev + 1);
        setTargetMessage("Discord通知先を削除しました。");
      }
    } catch {
      setTargetMessage(id ? "通知先を削除できませんでした。" : "Discord認証を開始できませんでした。");
    } finally { setTargetBusy(false); }
  }


  const [gameMode, setGameMode] =
    useState<GameMode>("team-bingo");
  const [inviteRoomCode, setInviteRoomCode] = useState("");
  const autoJoinHandled = useRef(false);
  useEffect(() => {

    if (new URLSearchParams(window.location.search).get("mode") === "tokuoma") setGameMode("tokuoma");
    const savedName = localStorage.getItem(SAVED_PLAYER_NAME_KEY);

    if (savedName) setPlayerName(savedName);

  }, []);

  useEffect(() => {
    let active = true;

    function updateDiscordUser(user: User | null) {
      if (!active) return;
      const isDiscord = user?.app_metadata?.provider === "discord" ||
        user?.identities?.some((identity) => identity.provider === "discord");
      const nextUser = isDiscord ? user : null;
      setDiscordUser(nextUser);
      if (nextUser) {
        const metadata = nextUser.user_metadata ?? {};
        const discordName = metadata.custom_claims?.global_name ||
          metadata.full_name || metadata.name || metadata.global_name ||
          metadata.user_name || metadata.preferred_username;
        if (typeof discordName === "string" && discordName.trim()) {
          const name = discordName.trim().slice(0, 20);
          setPlayerName(name);
          localStorage.setItem(SAVED_PLAYER_NAME_KEY, name);
        }
      }
      setIsAuthLoading(false);
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => updateDiscordUser(session?.user ?? null)
    );
    void supabase.auth.getUser().then(({ data }) => {
      updateDiscordUser(data.user);
    }).catch((error) => {
      console.error("Discord認証状態の取得に失敗:", error);
      if (active) setIsAuthLoading(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function signInWithDiscord() {
    if (isSigningIn) return;
    setIsSigningIn(true);
        const redirectUrl = new URL("/", window.location.origin);
    if (gameMode === "tokuoma") redirectUrl.searchParams.set("mode", "tokuoma");
    const joinCode = new URLSearchParams(window.location.search)
      .get("join")?.trim().toUpperCase();

    if (joinCode && /^[A-HJ-NP-Z2-9]{6}$/.test(joinCode)) {
      redirectUrl.searchParams.set("join", joinCode);
    }

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "discord",
      options: { redirectTo: redirectUrl.toString() },
    });
    if (error) {
      console.error(error);
      alert("Discordログインを開始できませんでした。設定を確認してください。");
      setIsSigningIn(false);
    }
  }

  async function signOutDiscord() {
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error(error);
      alert("ログアウトに失敗しました。");
      return;
    }
        setDiscordUser(null);
    setDiscordNotifyTarget("none");
    setCustomEnabled(false);
    setBotInstallUrl(null);
    setCustomTargets([]);
    setTargetMessage("");
  }
  function getDiscordAvatarUrl(user: User | null): string | null {
    if (!user) return null;

    const metadata = user.user_metadata ?? {};
    const avatarUrl = metadata.avatar_url || metadata.picture;

    if (typeof avatarUrl !== "string") return null;

    try {
      const url = new URL(avatarUrl);

      if (
        url.protocol === "https:" &&
        url.hostname === "cdn.discordapp.com"
      ) {
        return url.href;
      }
    } catch {
      return null;
    }

    return null;
  }
  const busy = isCreating || isJoining;

  function getDbGameMode() {

    return gameMode === "team-bingo"

      ? "team_bingo"

      : "all_battle";

  }

  function getRoomPath(code: string) {

    return gameMode === "team-bingo"

      ? `/room/${code}`

      : `/battle/${code}`;

  }

  function savePlayerIdentity(playerId: string, code: string, dbGameMode: string) {

    localStorage.setItem(SAVED_PLAYER_NAME_KEY, playerName.trim());

    sessionStorage.setItem("playerId", playerId);

    sessionStorage.setItem("roomCode", code);

    sessionStorage.setItem("gameMode", dbGameMode);

    localStorage.setItem("playerId", playerId);

    localStorage.setItem("roomCode", code);

    localStorage.setItem("gameMode", dbGameMode);

  }

  function handleCreateRoomClick() {

    if (busy) return;

    if (!playerName.trim()) {

      alert("プレイヤー名を入力してください。");

      return;

    }

    if (gameMode === "team-bingo" && localStorage.getItem(HIDE_ROOM_NOTICE_KEY) !== "true") {

      setSkipCreateNotice(false);

      setShowCreateNotice(true);

      return;

    }

    void createRoom();

  }



  function confirmCreateRoom() {

    if (skipCreateNotice) {

      localStorage.setItem(HIDE_ROOM_NOTICE_KEY, "true");

    }

    setShowCreateNotice(false);

    void createRoom();

  }



  // Discordログイン済みならそのセッションを維持し、
  // 未ログインの場合のみSupabaseの匿名認証を開始する。
 async function ensureAuthenticated(): Promise<string> {
  const { data: sessionData, error: sessionError } =
    await waitForAuth(supabase.auth.getSession());

  if (sessionError) throw sessionError;

  if (sessionData.session?.user) {
    return sessionData.session.user.id;
  }

  const { data, error: signInError } =
    await waitForAuth(supabase.auth.signInAnonymously());

  if (signInError) throw signInError;
  if (!data.user) {
    throw new Error("認証ユーザーを取得できませんでした");
  }

  return data.user.id;
}

  async function sendRoomNotification(roomCode: string, mode?: "tokuoma") {
    if (discordUser && discordNotifyTarget !== "none") {
      try {
        const { data: { session } } =
          await waitForAuth(supabase.auth.getSession());

        if (!session) {
          throw new Error("認証情報を取得できませんでした");
        }

        const response = await fetch("/api/discord/notify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            roomCode,
                mode,
            target: discordNotifyTarget,
          }),
          signal: AbortSignal.timeout(15000),
        });

        if (!response.ok) {
          throw new Error("Discord通知に失敗しました");
        }
      } catch {
        alert("ルームは作成されましたが、Discordへの通知に失敗しました。");
      }
    }
  }

  async function enterTokuoma(name: string, code?: string) {
    await ensureAuthenticated();
    const { room, status } = await requestTokuomaRoom(code ? { type: "join", code, name } : { type: "create", name });
    if (!room) {
      alert(status === 404 ? "そのルームは存在しません。" : status === 409 ? "このルームは満員です。" : "特おまのルームに接続できませんでした。");
      return;
    }
    localStorage.setItem(SAVED_PLAYER_NAME_KEY, name);
    if (!code) await sendRoomNotification(room.code, "tokuoma");
    router.push(`/tokuoma?join=${room.code}`);
  }

  async function createRoom() {
    if (busy || creating.current) return;

    const normalizedPlayerName = playerName.trim();
    if (!normalizedPlayerName) {
      alert("プレイヤー名を入力してください。");
      return;
    }

    creating.current = true;
    setIsCreating(true);


    try {
      if (gameMode === "tokuoma") {
        await enterTokuoma(normalizedPlayerName);
        return;
      }
      const authUserId = await ensureAuthenticated();

      for (


        let attempt = 0;

        attempt < 5;

        attempt += 1

      ) {

        const newCode =

          generateRoomCode();

        const { error: roomError } =

          await supabase

            .from("rooms")

            .insert({

              room_code: newCode,

              status: "waiting",

              game_mode:

                getDbGameMode(),

            });

        if (roomError) {

          if (

            roomError.code === "23505"

          ) {

            continue;

          }

          console.error(roomError);

          alert(

            roomError.code === "PGRST003" ? "データベースが混み合っています。少し待ってからお試しください。" : `部屋の作成結果を確認できませんでした（${newCode}）。再作成前に部屋の状態を確認してください。`

          );

          return;

        }

        const {

          data: hostPlayer,

          error: playerError,

        } = await supabase

          .from("player")

          .insert({

            room_code: newCode,

            player_name:

              normalizedPlayerName,

            team: null,

            is_host: true,
            auth_user_id: authUserId,
discord_avatar_url: getDiscordAvatarUrl(discordUser),
          })

          .select("id")

          .single();

        if (

          playerError ||

          !hostPlayer

        ) {

          console.error(playerError);

          alert(

            `部屋 ${newCode} のホスト登録を確認できませんでした。再作成前に部屋の状態を確認してください。`

          );

          return;

        }

               savePlayerIdentity(hostPlayer.id, newCode, getDbGameMode());

        await sendRoomNotification(newCode);

        router.push(

          getRoomPath(newCode)

        );

        return;

      }

      alert(

        "ルームコードの生成に失敗しました。"

      );

    } catch (error) {
      console.error("ルーム作成前の認証に失敗:", error);
      alert("認証に失敗しました。時間をおいて再度お試しください。");
    } finally {

      creating.current = false;
      setIsCreating(false);

    }

  }

     async function handleJoinRoom(
    targetRoomCode: string = roomCode,
    targetPlayerName: string = playerName,
    autoDetectMode: boolean = false,
    tokuomaInvite: boolean = false
  ) {
    if (busy || isAuthLoading || isSigningIn) return;

    const normalizedRoomCode =
      targetRoomCode.trim().toUpperCase();

    const normalizedPlayerName =
      targetPlayerName.trim();

    if (!normalizedPlayerName) {

      alert(

        "プレイヤー名を入力してください。"

      );

      return;

    }

    if (

      normalizedRoomCode.length !== 6

    ) {

      alert(

        "6文字のルームコードを入力してください。"

      );

      return;

    }

    setIsJoining(true);

    try {
      if (tokuomaInvite || (gameMode === "tokuoma" && !autoDetectMode)) {
        await enterTokuoma(normalizedPlayerName, normalizedRoomCode);
        return;
      }
      const authUserId = await ensureAuthenticated();

      const {

        data: room,

        error: roomError,

      } = await supabase

        .from("rooms")

        .select(

          "id, room_code, status, game_mode"

        )

        .eq(

          "room_code",

          normalizedRoomCode

        )

        .maybeSingle();

      if (

        roomError ||

        !room

      ) {

        alert(

          "そのルームは存在しません。"

        );

        return;

      }

           if (
        room.game_mode !== "team_bingo" &&
        room.game_mode !== "all_battle"
      ) {
        alert("対応していないゲームモードです。");
        return;
      }

      const expectedMode = room.game_mode;

      if (!autoDetectMode && expectedMode !== getDbGameMode()) {
        alert(
          gameMode === "team-bingo"
            ? "このルームは全員乱闘用です。"
            : "このルームはチームビンゴ用です。"
        );
        return;
      }

      setGameMode(
        expectedMode === "team_bingo"
          ? "team-bingo"
          : "all-battle"
      );

           // 認証IDを基準に既存プレイヤーを確認する。
      const { data: existingPlayer, error: existingPlayerError } =
        await supabase
          .from("player")
          .select("id, player_name")
          .eq("room_code", normalizedRoomCode)
          .eq("auth_user_id", authUserId)
          .maybeSingle();

      if (existingPlayerError) {
        console.error(existingPlayerError);
        alert("参加情報の確認に失敗しました。");
        return;
      }

      if (existingPlayer) {
        savePlayerIdentity(
          existingPlayer.id,
          normalizedRoomCode,
          expectedMode
        );

        if (expectedMode === "team_bingo") {
          if (room.status === "team_setup") {
            router.push(`/room/${normalizedRoomCode}/teams`);
          } else if (room.status === "teams_ready") {
            router.push(`/room/${normalizedRoomCode}/game`);
          } else {
            router.push(`/room/${normalizedRoomCode}`);
          }
        } else {
          router.push(
            room.status === "waiting"
              ? `/battle/${normalizedRoomCode}`
              : `/battle/${normalizedRoomCode}/game`
          );
        }

        return;
      }

      if (

        room.status !== "waiting"

      ) {

        alert(

          "このルームは現在参加できません。"

        );

        return;

      }

      const {

        count,

        error: countError,

      } = await supabase

        .from("player")

        .select("id", {

          count: "exact",

          head: true,

        })

        .eq(

          "room_code",

          normalizedRoomCode

        );

      if (countError) {

        console.error(countError);

        alert(

          "参加人数の確認に失敗しました。"

        );

        return;

      }

      const maxPlayers =

       expectedMode === "team_bingo"

          ? TEAM_BINGO_MAX_PLAYERS

          : ALL_BATTLE_MAX_PLAYERS;

      if (

        (count ?? 0) >= maxPlayers

      ) {

        alert(

         expectedMode === "team_bingo"
            ? "この部屋は満員です（8 / 8）"

            : "この部屋は満員です（2 / 2）"

        );

        return;

      }

      const {

        data: joinedPlayer,

        error: playerError,

      } = await supabase

        .from("player")

        .insert({

          room_code:

            normalizedRoomCode,

          player_name:

            normalizedPlayerName,

          team: null,

          is_host: false,
          auth_user_id: authUserId,
discord_avatar_url: getDiscordAvatarUrl(discordUser),
        })

        .select("id")

        .single();

      if (

        playerError ||

        !joinedPlayer

      ) {

        console.error(playerError);

        alert(

          "部屋への参加に失敗しました。"

        );

        return;

      }

      savePlayerIdentity(joinedPlayer.id, normalizedRoomCode, expectedMode);

           router.push(
        expectedMode === "team_bingo"
          ? `/room/${normalizedRoomCode}`
          : `/battle/${normalizedRoomCode}`
      );

    } catch (error) {
      console.error("ルーム参加前の認証に失敗:", error);
      alert("認証に失敗しました。時間をおいて再度お試しください。");
    } finally {

      setIsJoining(false);

    }

  }
  useEffect(() => {
    if (isAuthLoading || isSigningIn || busy) return;

    const code = new URLSearchParams(window.location.search)
      .get("join")?.trim().toUpperCase();

    if (!code || autoJoinHandled.current) return;
    const tokuomaInvite = new URLSearchParams(window.location.search).get("mode") === "tokuoma";

    autoJoinHandled.current = true;

    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) {
      alert("招待URLのルームコードが無効です。");
      return;
    }

    setInviteRoomCode(code);
    setRoomCode(code);
    setShowJoinForm(true);

    if (!playerName.trim()) return;

    void handleJoinRoom(code, playerName, !tokuomaInvite, tokuomaInvite);
  }, [isAuthLoading, isSigningIn, busy, playerName]);
  function selectMode(

    mode: GameMode

  ) {

    setGameMode(mode);
    const url = new URL(location.href);
    if (mode === "tokuoma") url.searchParams.set("mode", mode);
    else url.searchParams.delete("mode");
    history.replaceState(history.state, "", url);
    setMenuOpen(false);

    setRoomCode("");

    setShowJoinForm(false);

  }

  return (

    <main

      style={{

        minHeight: "100vh",

        display: "grid",

        placeItems: "center",

        padding: 20,

        background:

          "linear-gradient(180deg, #f8f9fc 0%, #eef1f6 100%)",

        color: "#222",

      }}

    >

      <section

        style={{

          position: "relative",

          width: "100%",

          maxWidth: 560,

          padding: "32px 30px",

          borderRadius: 22,

          backgroundColor: "white",

          boxShadow:

            "0 12px 32px rgba(0,0,0,0.12)",

        }}

      >

        <button

          type="button"

          onClick={() =>

            setMenuOpen(

              (current) => !current

            )

          }

          aria-label="メニュー"

          style={{

            position: "absolute",

            top: 18,

            right: 18,

            width: 46,

            height: 46,

            border:

              "1px solid #ddd",

            borderRadius: 12,

            backgroundColor: "white",

            fontSize: 25,

            fontWeight: 900,

            cursor: "pointer",

            zIndex: 20,

          }}

        >

          ☰

        </button>

        {menuOpen && (

          <>

            <div

              onClick={() =>

                setMenuOpen(false)

              }

              style={{

                position: "fixed",

                inset: 0,

                backgroundColor:

                  "rgba(0,0,0,0.25)",

                zIndex: 10,

              }}

            />

            <div

              style={{

                position: "absolute",

                top: 72,

                right: 18,

                width: 260,

                padding: 14,

                borderRadius: 16,

                backgroundColor:

                  "white",

                boxShadow:

                  "0 12px 30px rgba(0,0,0,0.22)",

                zIndex: 30,

              }}

            >

              <div

                style={{

                  padding:

                    "8px 8px 12px",

                  fontWeight: 1000,

                  fontSize: 17,

                }}

              >

                ゲームモード

              </div>

              <button

                type="button"

                onClick={() =>

                  selectMode(

                    "team-bingo"

                  )

                }

                style={{

                  width: "100%",

                  padding:

                    "14px 12px",

                  border:

                    gameMode ===

                    "team-bingo"

                      ? "3px solid #6a1b9a"

                      : "1px solid #ddd",

                  borderRadius: 11,

                  backgroundColor:

                    gameMode ===

                    "team-bingo"

                      ? "#f5eaff"

                      : "white",

                  color: "#4a126d",

                  fontWeight: 900,

                  fontSize: 16,

                  textAlign: "left",

                }}

              >

                🎲 チームビンゴ

              </button>

              <button

                type="button"

                onClick={() =>

                  selectMode(

                    "all-battle"

                  )

                }

                style={{

                  width: "100%",

                  marginTop: 10,

                  padding:

                    "14px 12px",

                  border:

                    gameMode ===

                    "all-battle"

                      ? "3px solid #e65100"

                      : "1px solid #ddd",

                  borderRadius: 11,

                  backgroundColor:

                    gameMode ===

                    "all-battle"

                      ? "#fff0e6"

                      : "white",

                  color: "#bf360c",

                  fontWeight: 900,

                  fontSize: 16,

                  textAlign: "left",

                }}

              >

                ⚔️ 全員乱闘

              </button>

              <button type="button" aria-pressed={gameMode === "tokuoma"} onClick={() => selectMode("tokuoma")}
                style={{ width: "100%", marginTop: 10, padding: "14px 12px", border: gameMode === "tokuoma" ? "2px solid #0f766e" : "1px solid #ddd",
                  borderRadius: 11, backgroundColor: gameMode === "tokuoma" ? "#edf8f6" : "white", color: "#0f766e", fontWeight: 900, fontSize: 16, textAlign: "left" }}>
                🎭 特おま
              </button>

              <div style={{ height: 1, backgroundColor: "#eee", margin: "14px 0" }} />

              <button

                type="button"

                onClick={() => {

                    window.open("/stream", "_blank", "noopener,noreferrer");

                    setMenuOpen(false);

                  }}

                style={{

                  width: "100%",

                  padding: "13px 12px",

                  border: "1px solid #ddd",

                  borderRadius: 11,

                  backgroundColor: "white",

                  color: "#333",

                  fontWeight: 900,

                  fontSize: 16,

                  textAlign: "left",

                  cursor: "pointer",

                }}

              >

                📺 配信者用ページ

              </button>

              <button

                type="button"

                onClick={() => router.push("/help")}

                style={{

                  width: "100%",

                  marginTop: 10,

                  padding: "13px 12px",

                  border: "1px solid #ddd",

                  borderRadius: 11,

                  backgroundColor: "white",

                  color: "#333",

                  fontWeight: 900,

                  fontSize: 16,

                  textAlign: "left",

                  cursor: "pointer",

                }}

              >

                ❓ ヘルプ・使い方

              </button>

            </div>

          </>

        )}

        <div

          style={{

            textAlign: "center",

            marginBottom: 30,

            paddingTop: 44,

          }}

        >

          <h1

            style={{

              margin: 0,

              fontSize:

                "clamp(24px, 6vw, 42px)",

              whiteSpace: "nowrap",

              letterSpacing:

                "-0.03em",

            }}

          >

            ななほしのビンゴツール

          </h1>

          <div

            style={{

              marginTop: 6,

              color:

                gameMode === "all-battle" ? "#e65100" : "#6a1b9a",

              fontWeight: 900,

              fontSize: 18,

            }}

          >

            ONLINE

          </div>

          <div

            style={{

              marginTop: 8,

              color: "#666",

              fontSize: 14,

              fontWeight: 700,

            }}

          >

            {gameMode ===

            "team-bingo"

              ? "4〜8人対応・奇数人数OK"

              : gameMode === "tokuoma" ? "🎭 特おま・2人専用" : "2人専用・1 VS 1"}

          </div>

        </div>

        <div style={{ marginBottom: 22, display: "grid", gap: 10 }}>
          {discordUser ? (
            <div style={{ background: "#eef7f1", border: "1px solid #c4e6cd", borderRadius: 12, padding: 14 }}>
              <div style={{ fontWeight: 800, color: "#176338" }}>✓ Discord連携中</div>
            <div style={{
  marginTop: 10,
  display: "flex",
  alignItems: "center",
  gap: 10,
  fontSize: 14,
  color: "#333"
}}>
  {getDiscordAvatarUrl(discordUser) && (
    <img
      src={getDiscordAvatarUrl(discordUser) ?? undefined}
      alt="Discordアイコン"
      referrerPolicy="no-referrer"
      style={{
        width: 40,
        height: 40,
        borderRadius: "50%",
        objectFit: "cover"
      }}
    />
  )}
  <span>
    {discordUser.user_metadata?.full_name ||
      discordUser.user_metadata?.name ||
      discordUser.user_metadata?.user_name ||
      "Discordユーザー"}
  </span>
</div>
              <button type="button" onClick={signOutDiscord} style={{ marginTop: 10, border: "1px solid #ccc", borderRadius: 8, background: "white", padding: "8px 12px", cursor: "pointer" }}>
                Discordからログアウト
              </button>
              {customEnabled && (
                <details style={{marginTop:12}}>
                  <summary>Discord通知先設定</summary>
                  <p>Discordで権限を持つ人が、サーバーのメンバー向けの通知先を追加できます。</p>
                  {botInstallUrl && <div style={{ margin: "8px 0 12px" }}>
                    <a href={botInstallUrl} target="_blank" rel="noopener noreferrer"
                      style={discordSetupActionStyle}>① 通知Botをサーバーに追加</a>
                    <p>サーバーごとに初回だけ。サーバーを管理できる人が追加してください。</p>
                  </div>}
                  <div style={{ margin: "8px 0 12px" }}>
                    <button type="button" disabled={targetBusy} onClick={() => void changeDiscordTarget()}
                      style={{
                        ...discordSetupActionStyle,
                        border: 0, background: "transparent", fontFamily: "inherit", fontSize: "inherit",
                        cursor: targetBusy ? "default" : "pointer",
                        opacity: targetBusy ? 0.65 : 1,
                      }}>
                      {botInstallUrl ? "② Discordで通知先チャンネルを追加" : "Discordで通知先を追加"}
                    </button>
                    <p>通知するチャンネルをDiscordで選んで承認してください。ウェブフックの管理権限が必要です。</p>
                  </div>
                  <ul>
                    {customTargets.map(target => <li key={target.id}>
                      {target.guildName} / #{target.channelName}{" "}
                      {target.canRemove && <button type="button" disabled={targetBusy} onClick={() => {
                        if (window.confirm("この通知先を削除しますか？")) void changeDiscordTarget(target.id);
                      }}>削除</button>}
                    </li>)}
                  </ul>
                </details>
              )}
              {targetMessage && <p role="status">{targetMessage}</p>}
            </div>
          ) : (
            <button
              type="button"
              onClick={signInWithDiscord}
              disabled={isAuthLoading || isSigningIn}
              style={{ width: "100%", padding: "14px 16px", border: "none", borderRadius: 12, background: "#5865F2", color: "white", fontSize: 16, fontWeight: 900, cursor: "pointer", opacity: isAuthLoading || isSigningIn ? 0.65 : 1 }}
            >
              {isAuthLoading ? "ログイン状態を確認中..." : isSigningIn ? "Discordに移動中..." : "Discordでログイン"}
            </button>
          )}
          <div style={{ fontSize: 12, color: "#666", textAlign: "center" }}>
            Discordログインは任意です。ログインしなくても遊べます。
          </div>
        </div>

        <label

          style={{

            display: "grid",

            gap: 7,

            fontWeight: 900,

          }}

        >

          プレイヤー名

          <input

            value={playerName}

            onChange={(e) => {

              setPlayerName(e.target.value);

              localStorage.setItem(SAVED_PLAYER_NAME_KEY, e.target.value);

            }}

            placeholder="名前を入力"

            maxLength={20}

            style={{

              width: "100%",

              boxSizing:

                "border-box",

              padding:

                "14px 15px",

              border:

                "1px solid #bbb",

              borderRadius: 10,

              fontSize: 17,

            }}

          />

        </label>

        <div

          style={{

            marginTop: 28,

            display: "grid",

            gap: 14,

          }}

        >
          <label style={{ display: "grid", gap: 7, fontWeight: 900 }}>
            Discord通知先
            <select
                            value={discordUser ? discordNotifyTarget : "none"}
              onChange={(e) => setDiscordNotifyTarget(e.target.value)}
              disabled={busy || isAuthLoading || !discordUser}
              style={{
                width: "100%",
                padding: "12px 14px",
                border: "1px solid #bbb",
                borderRadius: 10,
                backgroundColor: "white",
                fontSize: 15,
                color: "#333",
              }}
            >
              <option value="none">通知しない</option>
              <option value="channel1">チービンツール部屋コード貼り付け部屋</option>
              {customEnabled && customTargets.map(target => <option key={target.id} value={target.id}>
                {target.guildName} / #{target.channelName}
              </option>)}
            </select>
                        {!discordUser && (
              <span style={{ fontSize: 12, color: "#666", fontWeight: 400 }}>
                ※ Discord通知を利用するにはログインが必要です。
              </span>
            )}
          </label>
          {discordId && targetError && (
            <div role="alert" className="mb-3 text-sm text-red-800">
              {targetError}
              <button type="button" className="underline" onClick={() => setTargetRefresh(n => n + 1)}>再取得</button>
            </div>
          )}
          <button

            type="button"

            onClick={handleCreateRoomClick}

            disabled={busy}

            style={{

              width: "100%",

              padding:

                "17px 20px",

              border: "none",

              borderRadius: 12,

              backgroundColor:

                gameMode === "tokuoma" ? "#0f766e" : gameMode === "all-battle" ? "#e65100" : "#6a1b9a",

              color: "white",

              fontSize: 18,

              fontWeight: 900,

              opacity:

                busy ? 0.65 : 1,

            }}

          >

            {isCreating

              ? "部屋を作成中..."

              : gameMode ===

                  "team-bingo"

                ? "🎲 部屋を作る"

                : gameMode === "tokuoma" ? "🎭 特おまの部屋を作る" : "⚔️ 全員乱闘の部屋を作る"}

          </button>

          <button

            type="button"

            onClick={() =>

              setShowJoinForm(

                (current) =>

                  !current

              )

            }

            disabled={busy}

            style={{

              width: "100%",

              padding:

                "17px 20px",

              border: "none",

              borderRadius: 12,

              backgroundColor:

                "#1565d8",

              color: "white",

              fontSize: 18,

              fontWeight: 900,

              opacity:

                busy ? 0.65 : 1,

            }}

          >

            🔑 部屋に参加する

          </button>

        </div>

        {showJoinForm && (

          <div

            style={{

              marginTop: 20,

              padding: 18,

              borderRadius: 14,

              backgroundColor:

                "#f3f7ff",

              border:

                "2px solid #c7d9f7",

            }}

          >

            <label

              style={{

                display: "grid",

                gap: 7,

                fontWeight: 900,

              }}

            >

              ルームコード

              <input

                value={roomCode}

                onChange={(e) =>

                  setRoomCode(

                    e.target.value

                      .toUpperCase()

                      .replace(

                        /[^A-Z0-9]/g,

                        ""

                      )

                      .slice(0, 6)

                  )

                }

                placeholder="例：ABCD12"

                maxLength={6}

                style={{

                  width: "100%",

                  boxSizing:

                    "border-box",

                  padding:

                    "14px 15px",

                  border:

                    "1px solid #aaa",

                  borderRadius: 10,

                  fontSize: 17,

                  letterSpacing: 1,

                  backgroundColor:

                    "white",

                }}

              />

            </label>

            <button

              type="button"

                          onClick={() => void handleJoinRoom(
  roomCode,
  playerName,
  gameMode !== "tokuoma" && inviteRoomCode === roomCode
)}
disabled={busy || isAuthLoading || isSigningIn}

              style={{

                width: "100%",

                marginTop: 14,

                padding:

                  "15px 20px",

                border: "none",

                borderRadius: 12,

                backgroundColor:

                  "#0d47a1",

                color: "white",

                fontSize: 18,

                fontWeight: 900,

                opacity:

                  busy ? 0.65 : 1,

              }}

            >

              {isJoining

                ? "参加中..."

                : "🔑 この部屋に参加する"}

            </button>

          </div>

        )}

        {gameMode ===

          "all-battle" && (

          <div

            style={{

              marginTop: 22,

              padding: 14,

              borderRadius: 12,

              backgroundColor:

                "#fff3e0",

              color: "#bf360c",

              fontWeight: 800,

              lineHeight: 1.7,

              textAlign: "center",

            }}

          >

            ⚔️ ランダムキャラで1 VS 1

            <br />

            1勝につき1ポイント

            <br />

            使用キャラは以降の抽選から除外

          </div>

        )}

        {showCreateNotice && (

          <div

            role="presentation"

            style={{ position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.58)", zIndex: 100, display: "grid", placeItems: "center", padding: 16 }}

          >

            <div

              role="dialog"

              aria-modal="true"

              aria-labelledby="room-notice-title"

              style={{ width: "100%", maxWidth: 480, maxHeight: "90vh", overflowY: "auto", boxSizing: "border-box", background: "white", borderRadius: 18, padding: 24, boxShadow: "0 20px 50px rgba(0,0,0,0.25)" }}

            >

              <h2 id="room-notice-title" style={{ margin: "0 0 16px", fontSize: 22 }}>📢 ルーム作成前のお願い</h2>

              <p style={{ lineHeight: 1.7 }}>チームビンゴを円滑に進行するため、以下の点にご協力ください。</p>

              <div style={{ background: "#f6f2fb", padding: 16, borderRadius: 12, lineHeight: 1.8 }}>

                <p style={{ marginTop: 0 }}><strong>① チームリーダーの設定</strong></p>

                <p>ホストの方は、ご自身以外のプレイヤーを各チームのリーダーに設定してください。</p>

                <p><strong>② 勝敗登録について</strong></p>

                <p style={{ marginBottom: 0 }}>勝敗登録は、<strong>勝利したチームのリーダー</strong>が行ってください。</p>

              </div>

              <p style={{ fontSize: 13, color: "#555", lineHeight: 1.6 }}>※ スマホ版では、自分の所属チームが上に表示される仕様です。</p>

              <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", margin: "18px 0" }}>

                <input type="checkbox" checked={skipCreateNotice} onChange={(e) => setSkipCreateNotice(e.target.checked)} style={{ width: 18, height: 18 }} />

                次回以降、この注意事項を表示しない

              </label>

              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>

                <button type="button" onClick={() => { setShowCreateNotice(false); setSkipCreateNotice(false); }} disabled={busy} style={{ padding: "12px 16px", borderRadius: 10, border: "1px solid #ccc", background: "white", cursor: "pointer", fontWeight: 700 }}>キャンセル</button>

                <button type="button" onClick={confirmCreateRoom} disabled={busy} style={{ padding: "12px 16px", borderRadius: 10, border: "none", background: "#6a1b9a", color: "white", cursor: "pointer", fontWeight: 800 }}>確認して部屋を作成</button>

              </div>

            </div>

          </div>

        )}

      </section>

    </main>

  );

}
