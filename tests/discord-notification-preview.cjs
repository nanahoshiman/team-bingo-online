// Run the production build against fake credentials, no real network requests.
const assert = require("node:assert/strict");
const {spawn} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const fixture = () => {
  const original = global.fetch;
  const json = (v,status=200) => Response.json(v,{status});
  const discord = "123456789123456789";
  const guild = "223456789123456789";
  const channel = "323456789123456789";
  const webhook = "423456789123456789";
  const uid = "12345678-1234-4123-8123-123456789abc";
  const target = "22345678-1234-4123-8123-123456789abc";
  const crypto = require("node:crypto");
  const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
  const states = new Set([hash("A".repeat(43)),hash("B".repeat(43)),hash("C".repeat(43))]);
  const rooms = new Map([
    ["ABCD23", "team_bingo"],
    ["BCDE34", "team_bingo"],
    ["CDEF45", "team_bingo"],
    ["DEFG56", "all_battle"],
    ["EFGH67", "all_battle"],
    ["FGHJ78", "team_bingo"],
  ]);
  const reservedRooms = new Set();
  const tokuoma = new Map();
  const secondUid = "32345678-1234-4123-8123-123456789abc";
  const outsiderUid = "42345678-1234-4123-8123-123456789abc";
  let removed = false;
  let stored;
  global.fetch = async (input,init={}) => {
    const u = new URL(input instanceof Request ? input.url : input);
    const method = init.method || (input instanceof Request && input.method) || "GET";
    if (u.port === "54321") {
      const headers = new Headers(init.headers);
      const value = headers.get("authorization");
      if (u.pathname === "/auth/v1/user") {
        if (value === "Bearer two") return json({id:secondUid, is_anonymous:false, identities:[{provider:"discord",identity_data:{provider_id:discord}}]});
        if (value === "Bearer outsider") return json({id:outsiderUid, is_anonymous:false});
        const member = value === "Bearer valid";
        if (!member && value !== "Bearer departed") return json({msg:"invalid"},401);
        return json({id:uid, is_anonymous:false, identities:[{provider:"discord",identity_data:{provider_id:member?discord:"999456789123456789"}}]});
      }
      if (u.pathname.endsWith("/discord_notification_oauth_states") && method === "DELETE") {
        const state = u.searchParams.get("state_hash").slice(3);
        return json(states.delete(state) ? {user_id:uid,discord_id:discord} : null);
      }
      if (u.pathname.endsWith("/discord_notification_oauth_states") && method === "POST") return new Response(null,{status:201});
      if (u.pathname.endsWith("/discord_notification_targets")) {
        if (method === "POST") { removed = false; stored = JSON.parse(init.body); return new Response(null,{status:201}); }
        if (method === "DELETE") { removed = true; return new Response(null,{status:204}); }
        if (!stored || removed) return json(u.searchParams.has("id") ? null : []);
        const row = {...stored,id:target};
        return json(u.searchParams.has("id") ? row : [row]);
      }
      if (u.pathname.endsWith("/tokuoma_rooms")) {
        if (method === "POST") {
          const values = JSON.parse(init.body);
          if (tokuoma.has(values.room_code)) return json({code:"23505"},409);
          const row = {version:0,player_two_id:null,player_two_name:null,player_two_excluded:[],
            player_one_stream:false,player_two_stream:false,stream_token:null,state:null,discord_notified_at:null,...values};
          tokuoma.set(row.room_code,row);
          return json(row,201);
        }
        const token = u.searchParams.get("stream_token")?.slice(3);
        const code = u.searchParams.get("room_code")?.slice(3);
        const row = token ? [...tokuoma.values()].find(r => r.stream_token === token) : tokuoma.get(code);
        if (method === "PATCH") {
          if (u.searchParams.has("discord_notified_at")) {
            if (!row || row.discord_notified_at || row.player_one_id !== u.searchParams.get("player_one_id")?.slice(3)) return json(null);
            Object.assign(row,JSON.parse(init.body));
            return json({room_code:code});
          }
          if (!row || row.version !== Number(u.searchParams.get("version")?.slice(3))) return json(null);
          Object.assign(row,JSON.parse(init.body));
          return json(row);
        }
        return json(row ?? null);
      }
      if (u.pathname.endsWith("/rooms")) {
        const mode = rooms.get(u.searchParams.get("room_code")?.slice(3));
        return mode ? json({game_mode:mode}) : json({code:"PGRST116"},406);
      }
      if (u.pathname.endsWith("/rpc/reserve_discord_room_notification")) {
        const b=JSON.parse(init.body);
        if (b.p_target !== "channel1" || value !== "Bearer valid" || reservedRooms.has(b.p_room_code)) return json("denied");
        reservedRooms.add(b.p_room_code);
        return json("reserved");
      }
    }
    if (u.hostname === "discord.com") {
      if (u.pathname.endsWith("/oauth2/token")) {
        const code = new URLSearchParams(init.body).get("code");
        return json({access_token:code, webhook:{guild_id:guild,channel_id:channel,id:webhook,token:"a".repeat(45)}});
      }
      if (u.pathname.endsWith("/users/@me")) return json({id:new Headers(init.headers).get("authorization")==="Bearer mismatch" ? "888456789123456789" : discord});
      if (u.pathname.endsWith("/users/@me/guilds")) return json([{id:guild,owner:true,name:"Fixture Guild"}]);
      if (u.pathname.endsWith("/members/"+discord)) return json({user:{id:discord}});
      if (u.pathname.includes("/members/")) return json({message:"not a member"},404);
      if (u.pathname.endsWith("/channels/"+channel)) return json({id:channel,guild_id:guild,name:"fixture-channel"});
      if (u.pathname.includes("/webhooks/")) {
        if(method==="DELETE") return new Response(null,{status:204});
        const b=JSON.parse(init.body);
        const code = b.content.match(/ルームコード：([A-Z0-9]{6})/)?.[1];
        const isTokuoma = tokuoma.has(code);
        const expectedJoin = new URL((isTokuoma ? "/?mode=tokuoma&join=" : "/?join=")+code, process.env.DISCORD_NOTIFICATION_REDIRECT_URI).href;
        const expectedLabel = isTokuoma ? "特おま" : rooms.get(code) === "all_battle" ? "全員乱闘" : "チームビンゴ";
        if (!(isTokuoma ? tokuoma.get(code).discord_notified_at : rooms.has(code) && reservedRooms.has(code)) || b.allowed_mentions.parse.length || !b.content.includes(expectedJoin) || !b.content.includes(expectedLabel)) {
          throw Error("invalid notification payload, mode, or join origin");
        }
        if (code === "EFGH67") return json({message:"webhook unavailable"},404);
        return new Response(null,{status:204});
      }
    }
    if (u.hostname==="127.0.0.1" || u.hostname==="localhost") return original(input,init);
    throw Error("Unmocked request: " + u.origin + u.pathname);
  };
};

async function main() {
  const port=4339;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"tbo-test-"));
  const setup=path.join(dir,"mock.cjs");
  fs.writeFileSync(setup, "(" + fixture.toString() + ")();");
  const server=spawn(process.execPath,["--require",setup,"node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",String(port)],{
    env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",NEXT_PUBLIC_SUPABASE_URL:"http://127.0.0.1:54321",
      NEXT_PUBLIC_SUPABASE_ANON_KEY:"local-test-only",SUPABASE_SECRET_KEY:"sb_secret_fixture",SUPABASE_SERVICE_ROLE_KEY:"",
      DISCORD_CUSTOM_NOTIFICATIONS:"true",DISCORD_NOTIFICATION_BOT_TOKEN:"fixture",DISCORD_NOTIFICATION_BOT_CLIENT_ID:"523456789123456789",DISCORD_CLIENT_ID:"123456789123456789",
      DISCORD_CLIENT_SECRET:"fixture",DISCORD_NOTIFICATION_REDIRECT_URI:`https://localhost:${port}/api/discord/webhook/callback`,
      DISCORD_NOTIFICATION_ENCRYPTION_KEY:"a".repeat(64),DISCORD_WEBHOOK_URL:"https://discord.com/api/webhooks/legacy"},
    stdio:"inherit",
  });
  const url="http://127.0.0.1:"+port;
  const request=(path,opts={})=>fetch(url+path,{redirect:"manual",...opts});
  const headers=(token)=>({"Authorization":"Bearer "+token,"Content-Type":"application/json"});
  const notify=(target,token="valid",roomCode="ABCD23")=>request("/api/discord/notify",{method:"POST",headers:headers(token),body:JSON.stringify({target,roomCode})});
  const callback=(state,code,cookie=state)=>request("/api/discord/webhook/callback?state="+state+"&code="+code,{headers:{cookie:"__Host-tbo-discord-state="+cookie}});
  function result(r, expected) {assert.equal(r.status,303); assert.equal(new URL(r.headers.get("location")).searchParams.get("discordTarget"),expected);}
  try {
    for (let i=0;i<30;i++) {try {await request("/");break;}catch{await new Promise(r=>setTimeout(r,200));}}
    for (const p of ["/","/help","/stream"]) assert.equal((await request(p)).status,200);
    assert.equal((await request("/api/discord/webhook/targets")).status,401);
    assert.equal((await request("/api/discord/webhook/start",{method:"POST"})).status,401);
    const start = await request("/api/discord/webhook/start",{method:"POST",headers:{...headers("valid"),host:"localhost:"+port,"x-forwarded-proto":"https","x-forwarded-host":"localhost:"+port}});
    assert.equal(start.status,200);
    const {url:authorize}=await start.json();
    const state = new URL(authorize).searchParams.get("state");
    assert.match(state,/^[A-Za-z0-9_-]{43}$/);
    assert.match(start.headers.get("set-cookie"),/HttpOnly/i);
    assert.match(start.headers.get("set-cookie"),/Secure/i);
    result(await callback("A".repeat(43),"valid","B".repeat(43)),"invalid");
    result(await callback("B".repeat(43),"mismatch"),"invalid");
    result(await callback("A".repeat(43),"valid"),"saved");
    result(await callback("A".repeat(43),"valid"),"invalid");
    const list = await (await request("/api/discord/webhook/targets",{headers:headers("valid")})).json();
    const install = new URL(list.installUrl);
    assert.equal(install.origin, "https://discord.com");
    assert.equal(install.pathname, "/oauth2/authorize");
    assert.deepEqual(Object.fromEntries(install.searchParams), {
      client_id:"523456789123456789", scope:"bot", permissions:"1024", integration_type:"0",
    });
    assert.equal((await request("/api/discord/webhook/targets",{headers:headers("bad")})).status,401);
    assert.deepEqual(list.targets,[{id:"22345678-1234-4123-8123-123456789abc",guildName:"Fixture Guild",channelName:"fixture-channel",canRemove:true}]);
    assert.deepEqual((await (await request("/api/discord/webhook/targets",{headers:headers("departed")})).json()).targets,[]);
    assert.equal((await notify("channel1")).status,200);
    assert.equal((await notify(list.targets[0].id,"valid","BCDE34")).status,200);
    assert.equal((await notify(list.targets[0].id,"departed","CDEF45")).status,403);
    assert.equal((await notify("channel1","departed","FGHJ78")).status,403);
    assert.equal((await notify("channel1","valid","ZZZZ99")).status,404);
    assert.equal((await notify(list.targets[0].id,"valid","DEFG56")).status,200);
    assert.equal((await notify("channel1","valid","DEFG56")).status,403);
    assert.equal((await notify(list.targets[0].id,"valid","EFGH67")).status,502);
    const remove=(token)=>request("/api/discord/webhook/targets?id="+list.targets[0].id,{method:"DELETE",headers:headers(token)});
    assert.equal((await remove("departed")).status,404);
    assert.equal((await remove("valid")).status,200);
    const postGame=(token,body)=>request("/api/tokuoma/rooms",{method:"POST",headers:headers(token),body:JSON.stringify(body)});
    const getGame=(token,code)=>request("/api/tokuoma/rooms?code="+code,{headers:headers(token)});
    const getRoom=async (r,status=200)=>{
      assert.equal(r.status,status);
      return (await r.json()).room;
    };
    await getRoom(await postGame("bad",{type:"create",name:"no"}),401);
    const created=await getRoom(await postGame("valid",{type:"create",name:"First"}));
    const code=created.code;
    assert.match(code,/^[A-HJ-NP-Z2-9]{6}$/);
    await getRoom(await getGame("outsider",code),404);
    const postTokuomaNotice = (token, target, roomCode=code) => request("/api/discord/notify", {
      method:"POST", headers:headers(token), body:JSON.stringify({roomCode, target, mode:"tokuoma"})
    });
    assert.equal((await postTokuomaNotice("two","channel1")).status,403);
    assert.equal((await postTokuomaNotice("valid","00000000-0000-0000-0000-000000000000")).status,403);
    const dup = await Promise.all([postTokuomaNotice("valid","channel1"),postTokuomaNotice("valid","channel1")]);
    assert.deepEqual(dup.map(response=>response.status).sort(),[200,403]);
    const customRoom = await getRoom(await postGame("valid",{type:"create",name:"Custom"}));
    result(await callback("C".repeat(43),"valid"),"saved");
    assert.equal((await postTokuomaNotice("valid",list.targets[0].id,customRoom.code)).status,200);
    const joined=await getRoom(await postGame("two",{type:"join",code,name:"Second"}));
    assert.equal(joined.yourSeat,1);
    await getRoom(await postGame("outsider",{type:"join",code,name:"Third"}),409);
    const locked=await getRoom(await postGame("valid",{type:"action",code,version:joined.version,
      action:{type:"lockDraft",fighters:joined.view.players[0].dealt.slice(0,3)}}));
    const otherRead=await getRoom(await getGame("two",code));
    assert.equal(otherRead.view.players[0].lead,null);
    assert.equal(otherRead.view.players[0].reserves,null);
    await getRoom(await postGame("two",{type:"action",code,version:joined.version,
      action:{type:"lockDraft",fighters:joined.view.players[1].dealt.slice(0,3)}}),409);
    const fight=await getRoom(await postGame("two",{type:"action",code,version:locked.version,
      action:{type:"lockDraft",fighters:joined.view.players[1].dealt.slice(0,3)}}));
    assert.equal(fight.view.phase,"fight");
    await getRoom(await postGame("two",{type:"setStream",code,version:fight.version,enabled:true}),403);
    await getRoom(await postGame("outsider",{type:"setStream",code,version:fight.version,enabled:true}),404);
    const started=await getRoom(await postGame("valid",{type:"setStream",code,version:fight.version,enabled:true}));
    assert.match(started.streamToken,/^[0-9a-f-]{36}$/);
    assert.equal((await getRoom(await getGame("two",code))).streamToken,null);
    const watch=()=>request("/api/tokuoma/watch?token="+started.streamToken);
    const seen=await getRoom(await watch());
    assert.deepEqual(seen.players,[{name:"First"},{name:"Second"}]);
    assert.equal(seen.view.yourSeat,null);
    assert.equal(seen.streamToken,undefined);
    await getRoom(await postGame("two",{type:"setStream",code,version:started.version,enabled:false}),403);
    await getRoom(await watch());
    const stopped=await getRoom(await postGame("valid",{type:"setStream",code,version:started.version,enabled:false}));
    await getRoom(await watch(),404);
    const restarted=await getRoom(await postGame("valid",{type:"setStream",code,version:stopped.version,enabled:true}));
    assert.notEqual(restarted.streamToken,started.streamToken);
    await getRoom(await watch(),404);
    const report = (token,winner)=>postGame(token,{type:"action",code,version:restarted.version,
      action:{type:"reportResult",round:restarted.view.round,winner,stocks:1}});
    await getRoom(await report("two",0),403);
    await getRoom(await report("two",1),403);
    await getRoom(await report("outsider",1),404);
    const unchanged=await getRoom(await getGame("valid",code));
    assert.equal(unchanged.version,restarted.version);
    assert.deepEqual(unchanged.view.history,[]);
    const recorded=await getRoom(await report("valid",1));
    assert.equal(recorded.version,restarted.version+1);
    assert.equal(recorded.view.history[0].winner,1);
    assert.equal((await getRoom(await getGame("two",code))).view.history[0].winner,1);
    console.log("PASS: 特おま auth/member boundaries, room capacity, hidden picks, stale version rejection, host-only streaming, token revocation, and host-only result reporting");
    console.log("PASS: pages, OAuth start and single-use state, account mismatch, registration, membership, default/custom notification, both game modes, host check, duplicate prevention, webhook failure, and removal");
  } finally {server.kill(); fs.rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
