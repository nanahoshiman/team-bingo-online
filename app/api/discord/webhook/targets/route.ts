import { NextResponse } from "next/server";
import { adminDatabase, currentMember, notificationEnabled, notificationUser, storedWebhook, snowflakePattern, targetPattern } from "@/lib/discord-notification-store";

const response = (data: unknown, status = 200) => NextResponse.json(data, { status, headers:{"Cache-Control":"no-store"} });
const unavailable = () => response({error:"通知先を確認できませんでした"},503);
function notificationBotInstallUrl() {
  const id = process.env.DISCORD_NOTIFICATION_BOT_CLIENT_ID ?? "";
  if (!snowflakePattern.test(id)) return null;
  const url = new URL("https://discord.com/oauth2/authorize");
  // Server installation and channel visibility only: messages are sent via approved webhooks.
  url.search = new URLSearchParams({ client_id: id, scope: "bot", permissions: "1024", integration_type: "0" }).toString();
  return url.href;
}
export async function GET(request: Request) {
  if (!notificationEnabled()) return response({enabled:false, targets:[]});
  try {
    const user = await notificationUser(request);
    if (!user) return response({error:"Discordログインが必要です"},401);
    const { data, error } = await adminDatabase().from("discord_notification_targets")
      .select("id,guild_id,guild_name,channel_name,registered_by").order("created_at").limit(1000)
      .retry(false).abortSignal(AbortSignal.timeout(10000));
    if (error) {
      console.error("Notification targets database read failed", error.code || "network_timeout");
      return unavailable();
    }
    const guildIds = [...new Set(data.map(row => String(row.guild_id)))];
    const allowed = new Set<string>();
    for (let i=0; i<guildIds.length; i+=8) {
      await Promise.all(guildIds.slice(i,i+8).map(async id => {
        if (await currentMember(id,user.discordId)) allowed.add(id);
      }));
    }
    return response({enabled:true, installUrl:notificationBotInstallUrl(), targets:data.filter(row => allowed.has(row.guild_id)).map(row => ({
      id:row.id, guildName:row.guild_name, channelName:row.channel_name, canRemove:row.registered_by === user.userId,
    }))});
  } catch { return unavailable(); }
}

export async function DELETE(request: Request) {
  if (!notificationEnabled()) return unavailable();
  try {
    const user = await notificationUser(request);
    if (!user) return response({error:"Discordログインが必要です"},401);
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!targetPattern.test(id)) return response({error:"通知先が無効です"},400);
    const db = adminDatabase();
    const {data:row,error} = await db.from("discord_notification_targets")
      .select("guild_id,channel_id,webhook_ciphertext").eq("id",id).eq("registered_by",user.userId).maybeSingle();
    if (error) return unavailable();
    if (!row || !await currentMember(row.guild_id,user.discordId)) return response({error:"通知先を削除できません"},404);
    const result = await fetch(storedWebhook(row), {method:"DELETE",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(5000)});
    if (!result.ok && result.status !== 404) return unavailable();
    const {error:deleteError} = await db.from("discord_notification_targets").delete().eq("id",id).eq("registered_by",user.userId);
    return deleteError ? unavailable() : response({success:true});
  } catch { return unavailable(); }
}
