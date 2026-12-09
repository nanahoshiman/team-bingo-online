import { NextRequest, NextResponse } from "next/server";
import { discordGuilds, discordIdentity, exchangeNotificationCode, matchesOAuthState } from "@/lib/discord-notification-oauth";
import { encryptCredential } from "@/lib/discord-notification-crypto";
import { validateRegistration } from "@/lib/discord-notification-validation";
import { adminDatabase, botGet, currentMember, notificationEnabled, oauthCookie, stateHash } from "@/lib/discord-notification-store";

export async function GET(request: NextRequest) {
  function finish(result: string) {
    const response = NextResponse.redirect(new URL("/?discordTarget=" + result, request.url), 303);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.cookies.set(oauthCookie, "", { path:"/", maxAge:0, httpOnly:true, secure:true, sameSite:"lax" });
    return response;
  }
  if (!notificationEnabled()) return finish("unavailable");
  try {
    const params = request.nextUrl.searchParams;
    const state = params.get("state") ?? "";
    const cookie = request.cookies.get(oauthCookie)?.value ?? "";
    if (!matchesOAuthState(cookie,state) || (params.has("iss") && params.get("iss") !== "https://discord.com")) return finish("invalid");
    const db = adminDatabase();
    const {data: pending, error: stateError} = await db.from("discord_notification_oauth_states").delete()
      .eq("state_hash",stateHash(state)).gt("expires_at",new Date().toISOString())
      .select("user_id,discord_id").maybeSingle();
    if (stateError || !pending) return finish("invalid");
    if (params.has("error")) return finish("cancelled");
    const code = params.get("code");
    if (!code || code.length > 2048) return finish("invalid");
    const response = await exchangeNotificationCode(code) as {access_token?:unknown; webhook?:{channel_id?:unknown}};
    if (typeof response.access_token !== "string" || !response.access_token) return finish("invalid");
    const [identity, guilds] = await Promise.all([discordIdentity(response.access_token), discordGuilds(response.access_token)]);
    const registration = validateRegistration(pending.discord_id, identity, guilds, response);
    const cleanup = async () => {
      try {
        await fetch("https://discord.com/api/v10/webhooks/" + registration.webhookId + "/" + registration.token, {
          method:"DELETE", redirect:"error", cache:"no-store", signal:AbortSignal.timeout(3000),
        });
      } catch { /* A failed cleanup may need removal from Discord's integration settings. */ }
    };
    if (!await currentMember(registration.guildId, pending.discord_id)) { await cleanup(); return finish("bot"); }
    const channel = await botGet("/channels/" + registration.channelId);
    if (!channel.ok) { await cleanup(); return finish("bot"); }
    const details = await channel.json();
    if (details.id !== registration.channelId || details.guild_id !== registration.guildId ||
        typeof details.name !== "string" || !details.name.trim() || details.name.length > 100) { await cleanup(); return finish("invalid"); }
    const { error } = await db.from("discord_notification_targets").insert({
      guild_id:registration.guildId, channel_id:registration.channelId, guild_name:registration.guildName,
      channel_name:details.name, registered_by:pending.user_id,
      webhook_ciphertext:encryptCredential(registration.webhookId + ":" + registration.token, registration.guildId + ":" + registration.channelId),
    });
    if (error?.code === "23505") { await cleanup(); return finish("exists"); }
    return finish(error ? "unavailable" : "saved");
  } catch { return finish("invalid"); }
}
