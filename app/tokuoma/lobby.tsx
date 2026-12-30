"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { tokuomaFighters, type TokuomaAction, type TokuomaSeat } from "@/lib/tokuoma";
import type { MemberRoom } from "./match-types";
import { requestTokuomaRoom, type TokuomaCommand } from "./member-client";
import styles from "./lobby.module.css";

const roomPattern = /^[A-HJ-NP-Z2-9]{6}$/;
const nameFor = (id: string | null) => tokuomaFighters.find(fighter => fighter.id === id)?.name ?? "未選択";
function FighterLabel({ id }: { id: string }) {
  const fighter = tokuomaFighters.find(character => character.id === id);
  return <span className={styles.fighterLabel}>
    {fighter && <Image src={fighter.image} width={24} height={24} alt="" className="object-contain" />}
    {fighter?.name ?? "未選択"}
  </span>;
}
const codeText = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
const button = styles.primary;

function discordAvatar(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.origin === "https://cdn.discordapp.com" && !url.username && !url.password &&
      /^\/(avatars|embed\/avatars)\//.test(url.pathname) ? url.href : null;
  } catch { return null; }
}

type MatchView = NonNullable<MemberRoom["view"]>;

function ResultCallout({ title, name, detail, final }: { title: string; name: string; detail: string; final: boolean }) {
  return <div className={styles.resultCard} data-final={final}>
    <p className={styles.resultLabel}>{final && <span aria-hidden="true">🏆 </span>}{title}</p>
    <h2>{name}の勝利！</h2>
    <p className={styles.resultDetail}>{detail}</p>
  </div>;
}

function ResultFlash({ title, name, detail, final }: Parameters<typeof ResultCallout>[0]) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const timeout = setTimeout(() => setVisible(false), final ? 4200 : 2100);
    return () => clearTimeout(timeout);
  }, [final]);
  return <div role="status" aria-atomic="true" className={visible ? styles.resultFlash : undefined}>
    {visible && <ResultCallout title={title} name={name} detail={detail} final={final} />}
  </div>;
}

function MatchResults({ players, view }: { players: MemberRoom["players"]; view: MatchView }) {
  // A reloaded room shows the summary, but doesn't celebrate a past round again.
  const [initialCount] = useState(view.history.length);
  const latest = view.history.at(-1);
  const champion = view.phase === "finished" ? view.winner : null;
  const wins = view.history.reduce((score, result) => {
    score[result.winner] += 1;
    return score;
  }, [0, 0]);
  const playerName = (seat: TokuomaSeat) => players[seat]?.name ?? `プレイヤー ${seat + 1}`;
  const final = champion === null ? null : {
    title: "特おま セット勝者",
    name: playerName(champion),
    detail: `ゲーム勝数 ${wins[champion]} − ${wins[champion === 0 ? 1 : 0]}`,
    final: true,
  };
  const flash = latest && view.history.length > initialCount && (final ?? {
    title: `第${latest.round}戦 WIN!`,
    name: playerName(latest.winner),
    detail: `残り ${latest.winnerStocks} ストック`,
    final: false,
  });

  return <>
    {final && <div className={styles.finalResult}><ResultCallout {...final} /></div>}
    {flash && <ResultFlash key={view.history.length} {...flash} />}
  </>;
}

export default function TokuomaLobby({ invite }: { invite: string }) {
  const [room, setRoom] = useState<MemberRoom | null>(null);
  const [code, setCode] = useState(codeText(invite));
  const [name, setName] = useState("");
  const [selection, setSelection] = useState<string[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [resolvedInvite, setResolvedInvite] = useState<string | null>(null);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [resultDraft, setResultDraft] = useState<{ round: number; winner: TokuomaSeat; stocks: number } | null>(null);
  const pending = useRef(false);
  const activeCode = room?.code;
  useEffect(() => {
    const saved = localStorage.getItem("teamBingoPlayerName");
    if (saved) setName(saved);
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSignedIn(Boolean(session));
      setAuthReady(true);
      const metadata = session?.user.user_metadata;
      setAvatar(discordAvatar(metadata?.avatar_url ?? metadata?.picture));
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const invited = codeText(invite);
    if (!signedIn || !roomPattern.test(invited)) return;
    const request = new AbortController();
    void requestTokuomaRoom(undefined, invited, request.signal).then(answer => {
      if (!request.signal.aborted && answer.room) setRoom(previous => previous ?? answer.room);
    }).catch(() => {}).finally(() => {
      if (!request.signal.aborted) setResolvedInvite(invited);
    });
    return () => request.abort();
  }, [invite, signedIn]);

  useEffect(() => {
    if (!activeCode) return;
    const controller = new AbortController();
    let delay = 2200;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const answer = await requestTokuomaRoom(undefined, activeCode, controller.signal);
        if (!answer.room) throw new Error("Room unavailable");
        delay = 2200;
        if (!controller.signal.aborted) {
          setRoom(previous => previous && answer.room && answer.room.version >= previous.version ? answer.room : previous);
        }
      } catch {
        delay = Math.min(60000, delay * 2);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, delay);
    };
    timer = setTimeout(poll, 2200);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [activeCode]);

  async function send(command: TokuomaCommand) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const answer = await requestTokuomaRoom(command);
      if (answer.room) {
        setRoom(previous => !previous || previous.code !== answer.room?.code || answer.room.version >= previous.version ? answer.room : previous);
        if (command.type === "create" || command.type === "join") {
          setSelection([]);
          localStorage.setItem("teamBingoPlayerName", command.name);
          window.history.replaceState(null, "", `/tokuoma?join=${answer.room.code}`);
        }
        return;
      }
      if (answer.status === 409 && "version" in command) {
        const latest = await requestTokuomaRoom(undefined, command.code);
        if (latest.room) setRoom(latest.room);
        setMessage("相手側で状態が更新されました。内容を確認してもう一度操作してください。");
      } else {
        setMessage(answer.status === 401 ? "先にトップ画面でDiscordにログインしてください。"
          : answer.status === 409 ? "部屋は満員です。"
          : answer.status === 404 ? "部屋が見つかりません。コードを確認してください。"
          : "操作できませんでした。表示内容を確認してください。");
      }
    } catch { setMessage("接続を確認して、もう一度お試しください。"); }
    finally { pending.current = false; setBusy(false); }
  }

  const view = room?.view;
  const playerCount = room ? room.players.filter(Boolean).length : 0;
  const action = (value: TokuomaAction) => { if (room) void send({ type: "action", code: room.code, version: room.version, action: value }); };
  const readyResult = view?.phase === "fight" && resultDraft?.round === view.round ? resultDraft : null;
  return <main className={styles.shell}>
    <section className={styles.panel}>
      <header className={styles.heading}>
        <h1><Link href="/" title="ホーム画面へ戻る">ななほしのビンゴツール</Link></h1>
        <div>ONLINE</div>
        <p>🎭 特おま</p>
      </header>
      {message && <p role="status" className={styles.notice}>{message}</p>}
    {!room ? (!authReady || (signedIn && roomPattern.test(codeText(invite)) && resolvedInvite !== codeText(invite)))
      ? <p role="status" className={styles.wait}>ルームを読み込み中…</p>
      : <section className={styles.entry}>
      {!signedIn && <p className={styles.notice}><Link href={`/?mode=tokuoma&join=${encodeURIComponent(invite)}`} className="underline">トップ画面から入室する</Link>（Discordログインは任意）</p>}
      <label>プレイヤー名<input maxLength={20} placeholder="名前を入力" value={name} onChange={e => setName(e.target.value)} /></label>
      {!invite && <button className={styles.primary} disabled={busy || !name.trim() || !signedIn} onClick={() => void send({ type: "create", name: name.trim() })}>🎭 特おまの部屋を作る</button>}
      <div className={styles.join}>
        <label>ルームコード<input maxLength={6} value={code} placeholder="例：ABCD23" onChange={e => setCode(codeText(e.target.value))} autoCapitalize="characters" /></label>
        <button className={styles.joinButton} disabled={busy || !name.trim() || !signedIn || !roomPattern.test(code)} onClick={() => void send({ type: "join", code, name: name.trim() })}>🔑 この部屋に参加する</button>
      </div>
    </section> : <>
      <button type="button" className={styles.roomCode} aria-label={`ルームコード ${room.code} をコピー`} onClick={async () => {
        try { await navigator.clipboard.writeText(room.code); setMessage("ルームコードをコピーしました。"); }
        catch { setMessage("ルームコードをコピーできませんでした。"); }
      }}>
        <span>ルームコード</span>
        <strong>{room.code}</strong>
      </button>
      {view && <MatchResults key={room.code} players={room.players} view={view} />}
      <div className={styles.playerHeading}>
        <h2>参加者</h2>
        <span>{playerCount} / 2人</span>
      </div>
      <ul className={styles.playerList}>{room.players.map((player, seat) => {
        if (!player) return null;
        const self = seat === room.yourSeat;
        return <li key={seat} className={styles.player} data-self={self}>
          <div className={styles.identity}>
            {self && avatar
              ? <Image src={avatar} width={36} height={36} alt="" className={styles.avatar} referrerPolicy="no-referrer" unoptimized />
              : <span aria-hidden="true" className={styles.avatar}>👤</span>}
            <strong>{seat + 1}. {player.name}{self ? "（あなた）" : ""}</strong>
          </div>
          {seat === 0 && <span className={styles.host}>👑 ホスト</span>}
        </li>;
      })}</ul>
      {playerCount < 2 && <>
        <p role="status" className={styles.wait}>ゲーム開始まであと {2 - playerCount}人必要です</p>
        <button type="button" disabled className={styles.waitButton}>🎭 キャラ選択へ進む</button>
      </>}
      {view && <div className={styles.match}>
        <div className={styles.rosters}>
          {([room.yourSeat, room.yourSeat === 0 ? 1 : 0] as const).map(seat => {
            const player = view.players[seat];
            const self = seat === room.yourSeat;
            const picking = self && view.phase === "draft";
            return <section className={styles.fighters} data-self={self} key={seat}>
              <h2 className={styles.rosterTitle}>{self ? "自分" : "相手"}<span>{room.players[seat]?.name}</span></h2>
              <p>{player.locked && !player.lead ? "選択確定済み" : player.active ? nameFor(player.active) + " ／ 残り " + player.stocks : "選択中"}</p>
              <p>残りキャラ：{3 - player.losses}</p>
              {picking && <p className={styles.rosterHelp}>出したい順に3体をタップ。もう一度タップすると選択を外せます。</p>}
              <ul className={styles.rosterLine} role="list">
                {player.dealt.map(id => {
                  const selected = self && selection.includes(id);
                  return <li key={id}>
                    {picking ? <button type="button" className={styles.fighterCard} aria-pressed={selected}
                      disabled={busy || (selection.length === 3 && !selected)}
                      onClick={() => setSelection(previous => previous.includes(id) ? previous.filter(x => x !== id) : [...previous, id])}>
                      <FighterLabel id={id} />
                      {selected && <span className={styles.leadBadge}>{selection.indexOf(id) + 1}番手</span>}
                    </button> : <span className={styles.fighterCard}><FighterLabel id={id} /></span>}
                  </li>;
                })}
              </ul>
              {player.lead && <p>1番手：{nameFor(player.lead)}</p>}
              {player.reserves && <p>{player.orderedDraft ? `2番手：${nameFor(player.reserves[0])} ／ 3番手：${nameFor(player.reserves[1])}` : `控え：${player.reserves.map(nameFor).join("、")}`}</p>}
              {picking && <div className={styles.rosterActions}>
                <button type="button" className={button} disabled={busy || selection.length !== 3}
                  onClick={() => action({ type: "lockDraft", fighters: selection })}>この順番で確定</button>
                <p>両方が確定するまで選び直せます。</p>
              </div>}
            </section>;
          })}
        </div>
        {view.phase === "chooseSecond" && <section>
          <h2 className="font-bold">2番手を選択</h2>
          {view.pendingPlayer === room.yourSeat ? <div className="flex flex-wrap gap-2">{view.players[room.yourSeat].reserves?.map(id =>
            <button key={id} className={button} disabled={busy} onClick={() => action({ type: "chooseSecond", fighter: id })}><FighterLabel id={id} /></button>
          )}</div> : <p>相手が2番手を選択中です。</p>}
        </section>}
        {view.phase === "fight" && <section className="space-y-2">
          <h2 className="font-bold">第{view.round}戦の結果</h2>
          {room.yourSeat !== 0 ? <p>ホストが勝敗を登録するまでお待ちください。</p> : !readyResult ? <div className="flex flex-wrap gap-2">{([0, 1] as const).map(seat =>
            <button className={button} disabled={busy} key={seat} onClick={() => setResultDraft({ winner: seat, stocks: 1, round: view.round })}>
              {room.players[seat]?.name}の勝ち
            </button>)}</div> : <>
            <label>{room.players[readyResult.winner]?.name}の残りストック{" "}
              <select className="rounded border p-1" value={readyResult.stocks} onChange={e => setResultDraft({ ...readyResult, stocks: Number(e.target.value) })}>
                {Array.from({ length: view.players[readyResult.winner].stocks }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
              </select>
            </label>
            <div className="flex gap-2">
              <button className={button} disabled={busy} onClick={() => action({ type: "reportResult", ...readyResult })}>結果を確定</button>
              <button disabled={busy} onClick={() => setResultDraft(null)}>キャンセル</button>
            </div>
          </>}
        </section>}
        {view.history.length > 0 && <ol className="list-inside list-decimal">{view.history.map(round =>
          <li key={round.round}>{room.players[round.winner]?.name}の勝ち（残り{round.winnerStocks}）</li>
        )}</ol>}
        {room.yourSeat === 0 && <Link href={`/stream?mode=tokuoma&room=${room.code}`} target="_blank" rel="noreferrer" className={styles.primary}>
          📺 配信者用ページ
        </Link>}
      </div>}
    </>}
    <Link className={styles.exit} href="/?mode=tokuoma">🚪 トップへ戻る</Link>
    </section>
  </main>;
}
