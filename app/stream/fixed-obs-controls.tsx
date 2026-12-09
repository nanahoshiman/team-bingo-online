"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import styles from "./stream.module.css";

type LinkInfo = { token: string | null; roomCode: string | null };
type Action = "read" | "issue" | "select" | "select_tokuoma" | "stop" | "rotate";
const emptyLink = { token: null, roomCode: null };

export default function FixedObsControls({ roomCode, mode, ready, refresh, onSelect }: {
  roomCode: string; mode: "team_bingo" | "all_battle" | "tokuoma"; ready: boolean; refresh: number; onSelect(): void;
}) {
  const tokuoma = mode === "tokuoma";
  const [signedIn, setSignedIn] = useState(false);
  const [link, setLink] = useState<LinkInfo>(emptyLink);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
    let active = true;
    let generation = 0;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const eligible = Boolean(session?.user && !session.user.is_anonymous);
      const run = ++generation;
      setSignedIn(eligible);
      if (!eligible) {
        setLink(emptyLink);
        return;
      }
      if (event === "TOKEN_REFRESHED") return;
      // Skip the auth callback's lock before starting another Supabase request.
      setTimeout(async () => {
        if (!active || run !== generation) return;
        const { data, error } = await supabase.rpc("manage_obs_stream", { p_action: "read" });
        if (active && run === generation) setLink(error ? emptyLink : data as LinkInfo);
      }, 0);
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!signedIn || !refresh) return;
    const request = new AbortController();
    void (async () => {
      try {
        const { data, error } = await supabase.rpc("manage_obs_stream", { p_action: "read" }).abortSignal(request.signal);
        if (!request.signal.aborted && !error) setLink(data as LinkInfo);
      } catch { /* Keep the previously loaded link on a transient failure. */ }
    })();
    return () => request.abort();
  }, [signedIn, refresh]);

  async function change(action: Action) {
    setBusy(true);
    setMessage("");
    try {
      const { data, error } = await supabase.rpc("manage_obs_stream", {
        p_action: action,
        p_room_code: (action === "select" || action === "select_tokuoma") ? roomCode : null,
      });
      if (error) {
        setMessage(error.message.includes("room_access_required")
          ? (tokuoma ? "特おまの配信先は対戦中の部屋のホストだけが設定できます。" : "先に配信したい部屋へ参加してください。")
          : "OBSの設定を更新できませんでした。");
        return;
      }
      setLink(data as LinkInfo);
      if (action === "select" || action === "select_tokuoma") {
        setMessage("OBSの配信先を切り替えました。");
        onSelect();
      }
      if (action === "stop") setMessage("OBSを待機画面に戻しました。");
      if (action === "rotate") setMessage("新しいURLを発行しました。OBS側のURLも更新してください。");
    } catch {
      setMessage("OBSの設定を更新できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  async function signIn() {
    setBusy(true);
    setMessage("");
    try {
      const redirect = new URL("/stream", window.location.origin);
      try { sessionStorage.setItem("teamBingoStreamReturn", JSON.stringify({ mode, roomCode })); }
      catch { /* Login still works when the browser restricts session storage. */ }
      const { error } = await supabase.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: redirect.href } });
      if (error) throw error;
    } catch {
      setMessage("Discordログインを開始できませんでした。");
      setBusy(false);
    }
  }

  const url = link.token && origin ? `${origin}/obs/${link.token}` : "";
  return (
    <section className={styles.panel}>
      <h2>OBS用固定URL</h2>
      <p>OBSには最初の1回だけ登録。次からは上でモードと部屋を選ぶだけで切り替えられます。</p>
      {signedIn ? (
        <>
          {!url && <button type="button" className={styles.primary} disabled={busy} onClick={() => void change("issue")}>固定URLを発行</button>}
          {url && <>
            <label style={{ display: "grid", gap: 6 }}>OBSに登録するURL
              <input readOnly value={url} onFocus={event => event.currentTarget.select()} />
            </label>
            <p className={styles.feedback}>配信先：{link.roomCode ?? "なし（待機中）"}</p>
            <p>このURLを知っている人は配信画面を見られます。公開場所には貼らないでください。</p>
            <div className={styles.actions}>
              <button type="button" onClick={async () => {
                try { await navigator.clipboard.writeText(url); setMessage("固定URLをコピーしました。"); }
                catch { setMessage("URL欄を選んでコピーしてください。"); }
              }}>固定URLをコピー</button>
              <button type="button" className={styles.primary} disabled={busy || !ready}
                onClick={() => void change(tokuoma ? "select_tokuoma" : "select")}>このルームを配信する</button>
              <button type="button" disabled={busy || !link.roomCode} onClick={() => void change("stop")}>OBSを待機に戻す</button>
              <button type="button" disabled={busy} onClick={() => {
                if (window.confirm("今のOBS用URLを無効にして、新しいURLを発行しますか？")) void change("rotate");
              }}>URLを再発行</button>
            </div>
          </>}
        </>
      ) : <><p>固定URLの発行と配信先の変更にはDiscordログインが必要です。</p>
        <button type="button" className={styles.primary} disabled={busy} onClick={() => void signIn()}>Discordでログイン</button>
      </>}
      {message && <p role="status" className={styles.feedback}>{message}</p>}
    </section>
  );
}
