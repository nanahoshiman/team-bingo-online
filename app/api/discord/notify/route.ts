import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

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
    const { roomCode, target } = body ?? {};

    if (
      typeof roomCode !== "string" ||
      !/^[A-HJ-NP-Z2-9]{6}$/.test(roomCode) ||
      target !== "channel1"
    ) {
      return NextResponse.json(
        { error: "無効な通知情報です" },
        { status: 400 }
      );
    }

    const webhookUrl = process.env.DISCORD_WEBHOOK_URL;

    if (!webhookUrl) {
      return NextResponse.json(
        { error: "通知先が設定されていません" },
        { status: 503 }
      );
    }

    const { data: room, error: roomError } =
      await supabase
        .from("rooms")
        .select("game_mode")
        .eq("room_code", roomCode)
        .single();

    if (
      roomError ||
      !room ||
      !["team_bingo", "all_battle"].includes(room.game_mode)
    ) {
      return NextResponse.json(
        { error: "ルームを確認できませんでした" },
        { status: 404 }
      );
    }

    const { data: reservation, error: reserveError } =
      await supabase.rpc(
        "reserve_discord_room_notification",
        {
          p_room_code: roomCode,
          p_target: target,
        }
      );

    if (reserveError || reservation !== "reserved") {
      return NextResponse.json(
        { error: "通知条件を満たしていないか、通知受付済みです" },
        { status: 403 }
      );
    }

    const isBingo = room.game_mode === "team_bingo";

    const modeName = isBingo
      ? "🎲 チームビンゴ"
      : "⚔️ 全員乱闘";

    const joinUrl =
      `https://team-bingo-online.vercel.app/?join=${roomCode}`;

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