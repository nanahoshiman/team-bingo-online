import { NextResponse } from "next/server";
import { createOAuthState, notificationAuthorizeUrl } from "@/lib/discord-notification-oauth";
import { adminDatabase, notificationEnabled, notificationUser, oauthCookie, oauthSeconds, stateHash } from "@/lib/discord-notification-store";

export async function POST(request: Request) {
  if (!notificationEnabled()) return NextResponse.json({error:"通知先の追加は利用できません"}, {status:503});
  try {
    const user = await notificationUser(request);
    if (!user) return NextResponse.json({error:"Discordログインが必要です"}, {status:401});
    const callback = new URL(process.env.DISCORD_NOTIFICATION_REDIRECT_URI!);
    if (new URL(request.url).origin !== callback.origin)
      return NextResponse.json({error:"通知先の登録は指定された環境で開いてください"}, {status:400});
    const state = createOAuthState();
    const url = notificationAuthorizeUrl(state);
    const { error } = await adminDatabase().from("discord_notification_oauth_states").upsert({
      state_hash:stateHash(state), user_id:user.userId, discord_id:user.discordId,
      expires_at:new Date(Date.now() + oauthSeconds * 1000).toISOString(),
    }, {onConflict:"user_id"});
    if (error) throw error;
    const response = NextResponse.json({url}, {headers:{"Cache-Control":"no-store"}});
    response.cookies.set(oauthCookie, state, {path:"/", maxAge:oauthSeconds, httpOnly:true, secure:true, sameSite:"lax"});
    return response;
  } catch {
    return NextResponse.json({error:"Discord認証を開始できませんでした"}, {status:503});
  }
}
