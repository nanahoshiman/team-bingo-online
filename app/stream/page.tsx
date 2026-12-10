"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { requestTokuomaRoom } from "../tokuoma/member-client";
import type { MemberRoom } from "../tokuoma/match-types";
import FixedObsControls from "./fixed-obs-controls";
import styles from "./stream.module.css";

type Mode = "team_bingo" | "all_battle" | "tokuoma";
const roomPattern = /^[A-HJ-NP-Z2-9]{6}$/;
const cleanCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
const cleanMode = (value: string | null): Mode => value === "tokuoma" || value === "all_battle" ? value : "team_bingo";

export default function StreamLauncherPage() {
  return <Suspense fallback={<main className={styles.page}>配信者用ページを読み込み中…</main>}><StreamLauncher /></Suspense>;
}

function StreamLauncher() {
  const params = useSearchParams();
  const [roomCode, setRoomCode] = useState(() => cleanCode(params.get("room") ?? ""));
  const [mode, setMode] = useState<Mode>(() => cleanMode(params.get("mode")));
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [lookup, setLookup] = useState<{ code: string; room: MemberRoom | null } | null>(null);
  const ready = roomPattern.test(roomCode);
  const isTokuoma = mode === "tokuoma";
  const tokuoma = lookup?.code === roomCode ? lookup.room : null;
  const streamPath = !ready ? null : isTokuoma
    ? (tokuoma?.streamToken ? `/tokuoma/watch/${tokuoma.streamToken}` : null)
    : `/${mode === "all_battle" ? "battle" : "room"}/${roomCode}/stream`;
  const canManageTokuoma = tokuoma?.yourSeat === 0;
  const spectatorPath = !streamPath || mode === "team_bingo" ? null : mode === "all_battle"
    ? `/stream/watch?mode=all_battle&room=${roomCode}`
    : tokuoma?.streamToken ? `/stream/watch?mode=tokuoma&watch=${tokuoma.streamToken}` : null;

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem("teamBingoStreamReturn");
      if (!saved) return;
      sessionStorage.removeItem("teamBingoStreamReturn");
      if (params.has("mode") || params.has("room")) return;
      const draft = JSON.parse(saved) as { mode?: string; roomCode?: string };
      setMode(cleanMode(draft.mode ?? null));
      setRoomCode(cleanCode(draft.roomCode ?? ""));
    } catch { /* The launcher can be used without browser storage. */ }
  }, [params]);

  useEffect(() => {
    if (!isTokuoma || !roomPattern.test(roomCode)) return;
    const request = new AbortController();
    void requestTokuomaRoom(undefined, roomCode, request.signal).then(result => {
      if (!request.signal.aborted) setLookup({ code: roomCode, room: result.room });
    }).catch(() => {
      if (!request.signal.aborted) setLookup({ code: roomCode, room: null });
    });
    return () => request.abort();
  }, [isTokuoma, roomCode, refresh]);

  async function setTokuomaStream(enabled: boolean) {
    if (!ready || busy) return;
    setBusy(true);
    setFeedback("");
    try {
      const latest = await requestTokuomaRoom(undefined, roomCode);
      if (latest.status === 401) { setFeedback("Discordにログインしてからお試しください。"); return; }
      if (!latest.room || latest.room.yourSeat !== 0) { setFeedback("特おまは対象の部屋のホストだけが配信できます。"); return; }
      if (enabled && (!latest.room.view || latest.room.view.phase === "finished")) {
        setFeedback("2人が揃ってから、対戦が終了するまでに配信を開始してください。"); return;
      }
      const response = await requestTokuomaRoom({ type: "setStream", code: roomCode, version: latest.room.version, enabled });
      if (!response.room) { setFeedback("配信設定を更新できませんでした。もう一度お試しください。"); return; }
      setLookup({ code: roomCode, room: response.room });
      setRefresh(value => value + 1);
      setFeedback(enabled ? "配信画面を有効にしました。" : "配信画面を停止しました。");
    } catch { setFeedback("配信設定を更新できませんでした。"); }
    finally { setBusy(false); }
  }

  async function copyStreamUrl() {
    if (!streamPath) return;
    try {
      await navigator.clipboard.writeText(new URL(streamPath, window.location.origin).href);
      setFeedback("部屋専用URLをコピーしました。");
    } catch { setFeedback("コピーできませんでした。配信画面を開いてURLをコピーしてください。"); }
  }

  async function copySpectatorUrl() {
    if (!spectatorPath) return;
    try {
      await navigator.clipboard.writeText(new URL(spectatorPath, window.location.origin).href);
      setFeedback("観戦リンクをコピーしました。");
    } catch { setFeedback("観戦ページを開いて、アドレス欄からURLをコピーしてください。"); }
  }

  return <main className={styles.page}>
    <section className={styles.card}>
      <Link href="/" className={styles.back}>← トップへ戻る</Link>
      <header className={styles.header}>
        <span aria-hidden="true" className={styles.icon}>📺</span>
        <h1>配信者用ページ</h1>
        <p className={styles.brand}>TEAM BINGO ONLINE</p>
        <p>ここは配信の操作用です。OBSのブラウザソースには、このページではなく下の「OBS用固定URL」を貼り付けてください。</p>
      </header>

      <section className={styles.room} aria-label="配信する部屋">
        <label>ゲームモード
          <select value={mode} disabled={busy} onChange={event => {
            setMode(cleanMode(event.target.value)); setFeedback(""); setLookup(null);
          }}>
            <option value="team_bingo">🎲 チームビンゴ</option>
            <option value="all_battle">⚔️ 全員乱闘</option>
            <option value="tokuoma">🎭 特おま</option>
          </select>
        </label>
        <label>ルームコード
          <input value={roomCode} disabled={busy} onChange={event => {
            setRoomCode(cleanCode(event.target.value)); setFeedback(""); setLookup(null);
          }} placeholder="例：SBDV3N" maxLength={6} autoCapitalize="characters" autoComplete="off"
            spellCheck={false} className={styles.code} />
        </label>
      </section>

      <section className={styles.panel}>
        <h2>{mode === "team_bingo" ? "部屋専用の配信画面" : "観戦・部屋専用の配信画面"}</h2>
        {mode === "team_bingo"
          ? <p>この部屋だけを映すときや、ブラウザーで表示を確認するときに使えます。</p>
          : <p>観戦リンクを受け取った人は、対戦に参加せずに配信レイアウトを表示し、OBSにも追加できます。</p>}
        {isTokuoma && !streamPath && <p>{canManageTokuoma
          ? "2人が揃ったら配信画面を有効にして、観戦リンクを共有できます。"
          : "特おまを観戦する人は、ホストから観戦リンクを受け取ってください。"}</p>}
        <div className={styles.actions}>
          {streamPath && <a className={styles.primary} href={streamPath} target="_blank" rel="noreferrer">📺 配信画面を開く</a>}
          {streamPath && <button type="button" onClick={() => void copyStreamUrl()}>部屋専用URLをコピー</button>}
          {spectatorPath && <Link href={spectatorPath} target="_blank" rel="noreferrer" prefetch={false} className={styles.primary}>👀 観戦ページを開く</Link>}
          {spectatorPath && <button type="button" onClick={() => void copySpectatorUrl()}>観戦リンクをコピー</button>}
          {isTokuoma && canManageTokuoma && <button type="button" className={!streamPath ? styles.primary : undefined} disabled={!ready || busy}
            onClick={() => void setTokuomaStream(!streamPath)}>{streamPath ? "配信画面を停止" : "配信画面を有効にする"}</button>}
          {!isTokuoma && !ready && <p>6文字のルームコードを入力すると、配信画面を開けます。</p>}
        </div>
        {feedback && <p role="status" className={styles.feedback}>{feedback}</p>}
      </section>

      <FixedObsControls roomCode={roomCode} mode={mode} ready={ready} refresh={refresh} onSelect={() => setRefresh(value => value + 1)} />

      <details className={styles.panel}>
        <summary>OBSへの追加方法</summary>
        <ol className={styles.instructions}>
          <li>固定URL（おすすめ）か、部屋専用URLをコピーします。</li>
          <li>OBSの「ソース」欄で「＋」→「ブラウザ」を選び、URLを貼り付けます。</li>
          <li>幅を「1920」、高さを「1080」にして、ゲーム映像より上に配置します。</li>
          <li>固定URLなら、次回からはこのページで部屋を指定して「このルームを配信する」を押すだけです。</li>
        </ol>
      </details>
    </section>
  </main>;
}
