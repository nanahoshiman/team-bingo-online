"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { obsOverlayPath } from "@/lib/obs-stream";
import styles from "../stream.module.css";

export default function SpectatorPage() {
  return <Suspense fallback={<main className={styles.page}>観戦ページを読み込み中…</main>}><Spectator /></Suspense>;
}

function Spectator() {
  const params = useSearchParams();
  const [feedback, setFeedback] = useState("");
  const mode = params.get("mode");
  const path = mode === "all_battle" || mode === "tokuoma"
    ? obsOverlayPath({ mode, roomCode: params.get("room"), watchToken: params.get("watch") })
    : null;
  const title = mode === "tokuoma" ? "🎭 特おま" : "⚔️ 全員乱闘";

  async function copyLayout() {
    if (!path) return;
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
      setFeedback("OBSに貼るURLをコピーしました。");
    } catch { setFeedback("配信レイアウトを開いて、アドレス欄のURLをコピーしてください。"); }
  }

  return <main className={styles.page}>
    <section className={styles.card}>
      <meta name="referrer" content="no-referrer" />
      <Link href="/stream" className={styles.back}>← 配信者用ページ</Link>
      <header className={styles.header}>
        <p className={styles.brand}>{path ? title : "TEAM BINGO ONLINE"}</p>
        <h1>観戦・配信レイアウト</h1>
      </header>
      {path ? <>
        <p>対戦には参加しません。表示されるのは選手名やスコアなどの対戦情報です。ゲーム映像はOBSで別に重ねてください。</p>
        <iframe key={path} title="観戦用の配信レイアウト" src={path} referrerPolicy="no-referrer"
          className="mt-4 block aspect-video w-full rounded-xl border-0 bg-slate-900" />
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={() => void copyLayout()}>OBSに貼るURLをコピー</button>
          <a className={styles.primary} href={path} target="_blank" rel="noreferrer">配信レイアウトを開く</a>
        </div>
        <p className={styles.feedback} role="status">{feedback}</p>
      </> : <p>観戦リンクが無効です。配信者から新しいリンクを受け取ってください。</p>}
    </section>
  </main>;
}
