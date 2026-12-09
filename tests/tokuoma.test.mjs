// Run with: node --test tests/tokuoma.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tokuoma-test-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
execFileSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"),
  "--strict", "--target", "ES2022", "--module", "commonjs", "--skipLibCheck", "--outDir", tmp,
  path.join(root, "lib/tokuoma.ts")], { stdio: "inherit" });
const { default: {
  applyTokuomaAction: apply, createTokuomaMatch: createMatch, getTokuomaView: view,
  dealTokuomaFighters: deal, tokuomaFighters: fighters, TokuomaRuleError,
} } = await import(pathToFileURL(path.join(tmp, "tokuoma.js")).href);

const { default: { characters: sharedRoster } } = await import(pathToFileURL(path.join(tmp, "characters.js")).href);

function rng(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
const actorIds = ["private-alpha", "private-beta"];
const newMatch = (random = rng(42)) => createMatch(actorIds.map((id) => ({ id })), random);
function lock(state, seat, indices = [0, 1, 2]) {
  const fighters = indices.map((i) => state.players[seat].dealt[i]);
  return apply(state, actorIds[seat], { type: "lockDraft", fighters });
}
function report(state, winner, stocks, round = state.round) {
  return apply(state, actorIds[winner], { type: "reportResult", round, winner, stocks });
}
function choose(state, actorSeat, fighter) {
  return apply(state, actorIds[actorSeat], { type: "chooseSecond", fighter });
}
function fails(fn, code) {
  assert.throws(fn, (err) => err instanceof TokuomaRuleError && err.code === code);
}

test("draws five distinct fighters from the shared non-Mii roster, including DLC", () => {
  assert.deepEqual(fighters, sharedRoster);
  assert.ok(fighters.every(({id, name}) => !/^mii/i.test(id) && !/^mii/i.test(name)));
  for (const id of ["packun", "trail"]) {
    const index = fighters.findIndex(fighter => fighter.id === id);
    assert.ok(index >= 0);
    assert.equal(deal(() => (index + 0.5) / fighters.length)[0], id);
  }
  for (let seed = 0; seed < 100; seed++) {
    const hand = deal(rng(seed));
    assert.equal(new Set(hand).size, 5);
    assert.ok(hand.every(id => fighters.some(fighter => fighter.id === id)));
    for (const [a, b] of [["peach", "daisy"], ["samus", "samusd"], ["simon", "richter"]]) {
      assert.ok(!(hand.includes(a) && hand.includes(b)));
    }
  }
  const overlap = createMatch(actorIds.map(id => ({id})), () => 0);
  assert.deepEqual(overlap.players[0].dealt, overlap.players[1].dealt);
  assert.deepEqual(deal(rng(90)), deal(rng(90)));
  fails(() => deal(() => 1), "invalid_random");
  fails(() => createMatch([{ id: "same" }, { id: "same" }]), "invalid_players");
});

test("keeps selections private until both lock; revisions and first-picked lead work", () => {
  const initial = newMatch();
  const [left, right] = initial.players;
  const once = lock(initial, 0);
  const privateView = view(once, actorIds[0]);
  const opponentView = view(once, actorIds[1]);
  const publicView = view(once);
  assert.equal(initial.players[0].draft, null, "previous state remains unchanged");
  assert.equal(privateView.players[0].lead, left.dealt[0]);
  assert.equal(opponentView.players[0].lead, null);
  assert.equal(publicView.players[0].reserves, null);
  assert.equal(publicView.players[0].locked, true);
  assert.equal(publicView.yourSeat, null);
  assert.deepEqual(publicView.players[0].dealt, left.dealt);
  assert.deepEqual(publicView.players[1].dealt, right.dealt);
  assert.deepEqual(view(once, "not-a-player"), publicView);
  assert.ok(!JSON.stringify(publicView).includes(actorIds[0]));
  const revision = lock(once, 0, [4, 3, 0]);
  const started = lock(revision, 1, [3, 2, 0]);
  assert.equal(started.phase, "fight");
  assert.deepEqual(view(started).players.map(({ lead, active, stocks }) => ({ lead, active, stocks })), [
    { lead: left.dealt[4], active: left.dealt[4], stocks: 3 },
    { lead: right.dealt[3], active: right.dealt[3], stocks: 3 },
  ]);
  assert.deepEqual(view(started).players[0].reserves, [left.dealt[0], left.dealt[3]]);
  fails(() => lock(started, 0), "wrong_phase");
  fails(() => lock(initial, 0, [0, 0, 1]), "invalid_draft");
  fails(() => apply(once, "spectator", { type: "lockDraft", fighters: left.dealt.slice(0, 3) }), "not_player");
});

test("winner's stock carries over; loser chooses second then gets third; set can finish in three", () => {
  const state = lock(lock(newMatch(), 0), 1);
  const opening = state.players.map(({ active }) => active);
  const loser = state.players[1];
  fails(() => report(state, 0, 0), "invalid_result");
  fails(() => report(state, 0, 2, 2), "invalid_round");
  const pending = report(state, 0, 2);
  assert.equal(pending.round, 2);
  assert.equal(pending.phase, "chooseSecond");
  assert.equal(pending.pendingPlayer, 1);
  assert.equal(view(pending).players[0].active, opening[0]);
  assert.equal(view(pending).players[0].stocks, 2);
  assert.equal(view(pending).players[1].active, null);
  fails(() => report(pending, 0, 1), "wrong_phase");
  fails(() => choose(pending, 0, loser.dealt[2]), "not_your_turn");
  fails(() => choose(pending, 1, loser.dealt[3]), "invalid_fighter");
  const second = choose(pending, 1, loser.dealt[2]);
  assert.equal(view(second).players[1].stocks, 3);
  assert.equal(view(second).players[1].active, loser.dealt[2]);
  fails(() => report(second, 0, 3), "invalid_result");
  const third = report(second, 0, 1);
  assert.equal(third.round, 3);
  assert.equal(view(third).players[1].active, loser.dealt[1]);
  assert.equal(view(third).players[1].stocks, 3);
  const finished = report(third, 0, 1);
  assert.equal(finished.phase, "finished");
  assert.equal(finished.winner, 0);
  assert.deepEqual(finished.history.map(({ winnerStocks }) => winnerStocks), [2, 1, 1]);
  assert.deepEqual(finished.players[1].used, [loser.dealt[0], loser.dealt[2], loser.dealt[1]]);
  fails(() => report(finished, 0, 1), "wrong_phase");
});

test("alternating round wins permit five games; result carries stocks from winning fighter, not seat", () => {
  let state = lock(lock(newMatch(), 0), 1);
  const winnerSequence = [0, 1, 0, 1, 1];
  for (let i = 0; i < 5; i++) {
    const winner = winnerSequence[i];
    state = report(state, winner, Math.min(2, state.players[winner].stocks));
    if (state.pendingPlayer !== null) {
      const seat = state.pendingPlayer;
      state = choose(state, seat, state.players[seat].dealt[1]);
    }
    if (i < 4) assert.equal(state.phase, "fight");
  }
  assert.equal(state.phase, "finished");
  assert.equal(state.winner, 1);
  assert.equal(state.history.length, 5);
  assert.deepEqual(state.players.map(({ losses }) => losses), [3, 2]);
  const publicCopy = view(state);
  publicCopy.history[0].fighters[0] = "mutated";
  publicCopy.players[1].dealt[0] = "mutated";
  assert.notEqual(state.history[0].fighters[0], "mutated");
  assert.notEqual(state.players[1].dealt[0], "mutated");
});
