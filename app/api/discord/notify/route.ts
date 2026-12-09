import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { adminDatabase, currentMember, notificationEnabled, snowflakePattern, storedWebhook, targetPattern } from "@/lib/discord-notification-store";

export async function POST(request: Request) {
  try {
    const authorization = request.headers.get("authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return NextResponse.json(
        { error: "認証が必要です" },
        { status: 401 }
      );
    }

    const token = authorization.slice(7);

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          headers: { Authorization: `Bearer ${token}` },
        },
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      }
    );

    const { data: { user }, error: authError } =
      await supabase.auth.getUser(token);

    if (authError || !user) {
      return NextResponse.json(
        { error: "認証に失敗しました" },
        { status: 401 }
      );
    }

    if (!user.identities?.some(
      (identity) => identity.provider === "discord"
    )) {
      return NextResponse.json(
        { error: "Discordログインが必要です" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { roomCode, target, mode } = body ?? {};

    if (
      (mode !== undefined && mode !== "tokuoma") ||
      typeof roomCode !== "string" ||
      !/^[A-HJ-NP-Z2-9]{6}$/.test(roomCode) ||
      (target !== "channel1" && (typeof target !== "string" || !targetPattern.test(target)))
    ) {
      return NextResponse.json(
        { error: "無効な通知情報です" },
        { status: 400 }
      );
    }

    let webhookUrl = process.env.DISCORD_WEBHOOK_URL;
    let appOrigin = "https://team-bingo-online.vercel.app";
    const callback = process.env.DISCORD_NOTIFICATION_REDIRECT_URI;
    if (callback) {
      const url = new URL(callback);
      if (url.protocol !== "https:" || url.pathname !== "/api/discord/webhook/callback" || url.username || url.password || url.search || url.hash) {
        return NextResponse.json({ error: "通知の参加URLを確認できません" }, { status: 503 });
      }
      appOrigin = url.origin;
    } else if (process.env.VERCEL_ENV === "preview") {
      return NextResponse.json({ error: "検証環境の参加URLが設定されていません" }, { status: 503 });
    }
    if (target !== "channel1") {
      if (!notificationEnabled()) {
        return NextResponse.json({ error: "通知先を利用できません" }, { status: 503 });
      }
      const identity = user.identities.find(i => i.provider === "discord");
      const discordId = identity?.identity_data?.provider_id ?? identity?.identity_data?.sub ?? identity?.id;
      if (typeof discordId !== "string" || !snowflakePattern.test(discordId)) {
        return NextResponse.json({ error: "Discordアカウントを確認できません" }, { status: 403 });
      }
      const {data: row, error} = await adminDatabase().from("discord_notification_targets")
        .select("guild_id,channel_id,webhook_ciphertext").eq("id",target).maybeSingle();
      if (error || !row || !await currentMember(row.guild_id,discordId)) {
        return NextResponse.json({ error: "通知先を利用できません" }, { status: 403 });
      }
      webhookUrl = storedWebhook(row);
    }

    if (!webhookUrl) {
      return NextResponse.json(
        { error: "通知先が設定されていません" },
        { status: 503 }
      );
    }

    let modeName: string;
    let joinPath = `/?join=${roomCode}`;
    if (mode === "tokuoma") {
      // Compare host and reserve in one database update so concurrent calls cannot post twice.
      const { data: reserved, error } = await adminDatabase().from("tokuoma_rooms")
        .update({ discord_notified_at: new Date().toISOString() })
        .eq("room_code", roomCode)
        .eq("player_one_id", user.id)
        .is("discord_notified_at", null)
        .select("room_code")
        .maybeSingle();
      if (error || !reserved) {
        return NextResponse.json({ error: "通知条件を満たしていないか、通知受付済みです" }, { status: 403 });
      }
      modeName = "🎭 特おま";
      joinPath = `/?mode=tokuoma&join=${roomCode}`;
    } else {
      const { data: room, error: roomError } = await supabase.from("rooms")
        .select("game_mode").eq("room_code", roomCode).single();
      if (roomError || !room || !["team_bingo", "all_battle"].includes(room.game_mode)) {
        return NextResponse.json({ error: "ルームを確認できませんでした" }, { status: 404 });
      }
      const { data: reservation, error: reserveError } = await supabase.rpc("reserve_discord_room_notification", {
        p_room_code: roomCode, p_target: "channel1",
      });
      if (reserveError || reservation !== "reserved") {
        return NextResponse.json({ error: "通知条件を満たしていないか、通知受付済みです" }, { status: 403 });
      }
      modeName = room.game_mode === "team_bingo" ? "🎲 チームビンゴ" : "⚔️ 全員乱闘";
    }
    const joinUrl = new URL(joinPath, appOrigin).href;

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        content: [
          "📢 新しいルームが作成されました！",
          "",
          `ゲームモード：${modeName}`,
          `ルームコード：${roomCode}`,
          "",
          `参加はこちら：${joinUrl}`,
        ].join("\n"),
        allowed_mentions: {
          parse: [],
        },
      }),
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });

    if (!response.ok) {
      return NextResponse.json(
        { error: "Discordへの通知に失敗しました" },
        { status: 502 }
      );
    }

    return NextResponse.json({ success: true });

  } catch {
    return NextResponse.json(
      { error: "通知処理中にエラーが発生しました" },
      { status: 500 }
    );
  }
}
