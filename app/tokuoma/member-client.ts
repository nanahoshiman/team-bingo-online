import { supabase } from "@/lib/supabase";
import type { TokuomaAction } from "@/lib/tokuoma";
import type { MemberRoom } from "./match-types";

export type TokuomaCommand =
  | { type: "create"; name: string }
  | { type: "join"; code: string; name: string }
  | { type: "action"; code: string; version: number; action: TokuomaAction }
  | { type: "setStream"; code: string; version: number; enabled: boolean };
export async function requestTokuomaRoom(command?: TokuomaCommand, code?: string, signal?: AbortSignal) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { status: 401, room: null };
  const response = await fetch(command ? "/api/tokuoma/rooms" : `/api/tokuoma/rooms?code=${encodeURIComponent(code ?? "")}`, {
    method: command ? "POST" : "GET",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: command ? JSON.stringify(command) : undefined,
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
  const body = response.ok ? await response.json() as { room: MemberRoom } : null;
  return { status: response.status, room: body?.room ?? null };
}

