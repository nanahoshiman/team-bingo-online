import "server-only";

import { randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  applyTokuomaAction, createTokuomaMatch, getTokuomaView,
  TokuomaRuleError, type TokuomaAction, type TokuomaState,
} from "./tokuoma";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const roomPattern = /^[A-HJ-NP-Z2-9]{6}$/;
const keyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const options = { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } };
const fields = "room_code,version,player_one_id,player_two_id,player_one_name,player_two_name,player_one_stream,stream_token,state";

type Row = {
  room_code: string; version: number;
  player_one_id: string; player_two_id: string | null;
  player_one_name: string; player_two_name: string | null;
  player_one_stream: boolean;
  stream_token: string | null; state: TokuomaState | null;
};

function database() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,
    (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)!, options);
}
function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
function fail(status: number, error: string) { return json({ error }, status); }
const unavailable = () => fail(503, "現在、特おまルームに接続できません。");
const missing = () => fail(404, "特おまルームが見つかりません。");
const conflict = () => fail(409, "ルームが更新されました。最新の状態を確認してください。");
const invalid = () => fail(400, "入力内容を確認してください。");

async function authenticatedUser(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token || token.length > 8192) return null;
  const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, options);
  const { data, error } = await auth.auth.getUser(token);
  return error ? null : data.user?.id ?? null;
}
function seat(row: Row, user: string): 0 | 1 | null {
  return row.player_one_id === user ? 0 : row.player_two_id === user ? 1 : null;
}
function participant(row: Row, user: string, yourSeat: 0 | 1) {
  return json({ room: {
    code: row.room_code, version: row.version, yourSeat,
    players: [{ name: row.player_one_name },
      row.player_two_name === null ? null : { name: row.player_two_name }],
    view: row.state === null ? null : getTokuomaView(row.state, user),
    streamToken: yourSeat === 0 ? row.stream_token : null,
  } });
}
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!request.body || !/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 8192) { await reader.cancel(); return null; }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return asRecord(JSON.parse(text + decoder.decode()));
  } catch { return null; } finally { reader.releaseLock(); }
}
function playerInput(body: Record<string, unknown>) {
  if (typeof body.name !== "string") return null;
  const name = body.name.trim();
  if (!name || Array.from(name).length > 32 || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return { name };
}
function fighter(x: unknown): x is string { return typeof x === "string" && x.length >= 1 && x.length <= 64; }
function actionInput(input: unknown): TokuomaAction | null {
  const a = asRecord(input);
  if (!a) return null;
  if (a.type === "lockDraft" && Array.isArray(a.fighters) && a.fighters.length === 3 && a.fighters.every(fighter))
    return { type: "lockDraft", fighters: a.fighters };
  if (a.type === "chooseSecond" && fighter(a.fighter)) return { type: "chooseSecond", fighter: a.fighter };
  if (a.type === "reportResult" && typeof a.round === "number" && Number.isInteger(a.round) && a.round >= 1 && a.round <= 5 &&
    (a.winner === 0 || a.winner === 1) && typeof a.stocks === "number" && Number.isInteger(a.stocks) && a.stocks >= 1 && a.stocks <= 3)
    return { type: "reportResult", round: a.round, winner: a.winner, stocks: a.stocks };
  return null;
}

export async function getRoom(request: Request) {
  try {
    const user = await authenticatedUser(request);
    if (!user) return fail(401, "ログインが必要です。");
    const code = new URL(request.url).searchParams.get("code") ?? "";
    if (!roomPattern.test(code)) return invalid();
    const { data, error } = await database().from("tokuoma_rooms").select(fields).eq("room_code", code).maybeSingle<Row>();
    if (error) return unavailable();
    const n = data ? seat(data, user) : null;
    return n === null || !data ? missing() : participant(data, user, n);
  } catch { return unavailable(); }
}

export async function postRoom(request: Request) {
  try {
    const user = await authenticatedUser(request);
    if (!user) return fail(401, "ログインが必要です。");
    const body = await readBody(request);
    if (!body) return invalid();
    const db = database();
    if (body.type === "create") {
      const p = playerInput(body);
      if (!p) return invalid();
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
        const { data, error } = await db.from("tokuoma_rooms").insert({ room_code: code, player_one_id: user,
          player_one_name: p.name }).select(fields).single<Row>();
        if (!error && data) return participant(data, user, 0);
        if (error?.code !== "23505") return unavailable();
      }
      return unavailable();
    }
    if (typeof body.code !== "string" || !roomPattern.test(body.code)) return invalid();
    const { data: current, error } = await db.from("tokuoma_rooms").select(fields).eq("room_code", body.code).maybeSingle<Row>();
    if (error) return unavailable();
    if (!current) return missing();
    const n = seat(current, user);
    const revision = { version: current.version + 1 };
    let patch: Partial<Row>;
    let nextSeat: 0 | 1;
    switch (body.type) {
      case "join": {
        if (n !== null) return participant(current, user, n);
        if (current.player_two_id !== null) return fail(409, "このルームは満員です。");
        const p = playerInput(body);
        if (!p) return invalid();
        patch = { ...revision, player_two_id: user, player_two_name: p.name,
          state: createTokuomaMatch([{ id: current.player_one_id }, { id: user }]) };
        nextSeat = 1;
        break;
      }
      case "setStream": {
        if (n === null) return missing();
        if (n !== 0) return fail(403, "配信はホストだけが操作できます。");
        if (typeof body.enabled !== "boolean") return invalid();
        if (body.version !== current.version) return conflict();
        if (body.enabled && (!current.state || current.state.phase === "finished"))
          return fail(409, "対戦できる状態で配信を開始してください。");
        if (body.enabled === current.player_one_stream) return participant(current, user, 0);
        patch = { ...revision, player_one_stream: body.enabled,
          stream_token: body.enabled ? randomUUID() : null };
        nextSeat = 0;
        break;
      }
      case "action": {
        if (n === null) return missing();
        const action = actionInput(body.action);
        if (!action) return invalid();
        if (action.type === "reportResult" && n !== 0) return fail(403, "勝敗登録はホストだけができます。");
        if (body.version !== current.version) return conflict();
        if (current.state === null) return fail(409, "もう1人の入室を待ってください。");
        patch = { ...revision, state: applyTokuomaAction(current.state, user, action) };
        nextSeat = n;
        break;
      }
      default: return invalid();
    }
    const { data: updated, error: writeError } = await db.from("tokuoma_rooms").update(patch)
      .eq("room_code", current.room_code).eq("version", current.version).select(fields).maybeSingle<Row>();
    if (writeError) return unavailable();
    return updated ? participant(updated, user, nextSeat) : conflict();
  } catch (error) {
    return error instanceof TokuomaRuleError ? fail(422, "現在の進行では、その操作はできません。") : unavailable();
  }
}

export async function watchRoom(request: Request) {
  try {
    const token = new URL(request.url).searchParams.get("token") ?? "";
    if (!keyPattern.test(token)) return missing();
    const { data: row, error } = await database().from("tokuoma_rooms").select(fields).eq("stream_token", token).maybeSingle<Row>();
    if (error) return unavailable();
    if (!row?.state || !row.player_two_name || !row.player_one_stream) return missing();
    return json({ room: {
      code: row.room_code, version: row.version, players: [{ name: row.player_one_name }, { name: row.player_two_name }],
      view: getTokuomaView(row.state),
    } });
  } catch { return unavailable(); }
}
