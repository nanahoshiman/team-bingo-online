import "server-only";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { decryptCredential } from "./discord-notification-crypto";

export const oauthCookie = "__Host-tbo-discord-state";
export const oauthSeconds = 600;
export const snowflakePattern = /^[0-9]{17,20}$/;
export const targetPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const tokenPattern = /^[A-Za-z0-9_-]{20,200}$/;
export const stateHash = (s: string) => createHash("sha256").update(s).digest("hex");

const options = { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } };
export function notificationEnabled() {
  return process.env.DISCORD_CUSTOM_NOTIFICATIONS === "true" &&
    !!(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY) &&
    !!process.env.DISCORD_NOTIFICATION_BOT_TOKEN &&
    !!process.env.DISCORD_CLIENT_ID && !!process.env.DISCORD_CLIENT_SECRET &&
    !!process.env.DISCORD_NOTIFICATION_REDIRECT_URI &&
    /^[0-9a-f]{64}$/i.test(process.env.DISCORD_NOTIFICATION_ENCRYPTION_KEY ?? "");
}
export function adminDatabase() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,
    (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)!, options);
}
export async function notificationUser(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return null;
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, options);
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user || data.user.is_anonymous) return null;
  const identity = data.user.identities?.find(i => i.provider === "discord");
  const discordId = identity?.identity_data?.provider_id ?? identity?.identity_data?.sub ?? identity?.id;
  return typeof discordId === "string" && snowflakePattern.test(discordId)
    ? { userId: data.user.id, discordId } : null;
}
const api = "https://discord.com/api/v10";
export async function botGet(path: string) {
  return fetch(api + path, {
    headers: { Authorization: "Bot " + process.env.DISCORD_NOTIFICATION_BOT_TOKEN },
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(3000),
  });
}
export async function currentMember(guildId: string, discordId: string) {
  if (!snowflakePattern.test(guildId) || !snowflakePattern.test(discordId)) return false;
  try {
    const response = await botGet("/guilds/" + guildId + "/members/" + discordId);
    return response.ok && (await response.json()).user?.id === discordId;
  } catch { return false; }
}
export type StoredTarget = {guild_id:string; channel_id:string; webhook_ciphertext:string};
export function storedWebhook(row: StoredTarget) {
  const [id, token, extra] = decryptCredential(row.webhook_ciphertext, row.guild_id + ":" + row.channel_id).split(":");
  if (!snowflakePattern.test(id) || !tokenPattern.test(token) || extra !== undefined) throw new Error("Invalid webhook credential");
  return api + "/webhooks/" + id + "/" + token;
}
