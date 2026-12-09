import { characters, type Character } from "./characters";

// Existing modes share this roster (no Mii Fighters).
export const tokuomaFighters: readonly Character[] = characters;

const exclusivePartner: Readonly<Record<string, string>> = {
  peach: "daisy", daisy: "peach", samus: "samusd", samusd: "samus", simon: "richter", richter: "simon",
};

export type TokuomaSeat = 0 | 1;
export type TokuomaPair<T> = readonly [T, T];
export type TokuomaPhase = "draft" | "fight" | "chooseSecond" | "finished";
export type TokuomaEntry = Readonly<{ id: string }>;
type TokuomaPlayer = Readonly<{
  id: string;
  dealt: readonly string[];
  draft: readonly [string, string, string] | null;
  active: string | null;
  stocks: number;
  used: readonly string[];
  losses: number;
}>;
export type TokuomaResult = Readonly<{
  round: number;
  winner: TokuomaSeat;
  fighters: TokuomaPair<string>;
  winnerStocks: number;
}>;

/** Private, JSON-serializable state. Never return this object directly to a client. */
export type TokuomaState = Readonly<{
  phase: TokuomaPhase;
  players: TokuomaPair<TokuomaPlayer>;
  round: number;
  pendingPlayer: TokuomaSeat | null;
  winner: TokuomaSeat | null;
  history: readonly TokuomaResult[];
}>;

export type TokuomaViewPlayer = Readonly<{
  dealt: readonly string[];
  locked: boolean;
  lead: string | null;
  /** In deal order, not click order. Second slot remains undecided until chosen. */
  reserves: readonly [string, string] | null;
  active: string | null;
  stocks: number;
  used: readonly string[];
  losses: number;
}>;
export type TokuomaView = Readonly<{
  phase: TokuomaPhase;
  players: TokuomaPair<TokuomaViewPlayer>;
  round: number;
  pendingPlayer: TokuomaSeat | null;
  winner: TokuomaSeat | null;
  history: readonly TokuomaResult[];
  yourSeat: TokuomaSeat | null;
}>;

export type TokuomaAction =
  | Readonly<{ type: "lockDraft"; fighters: readonly string[] }>
  | Readonly<{ type: "chooseSecond"; fighter: string }>
  | Readonly<{ type: "reportResult"; round: number; winner: TokuomaSeat; stocks: number }>;

export type TokuomaRuleCode =
  | "invalid_players" | "invalid_random" | "not_player"
  | "wrong_phase" | "invalid_draft" | "not_your_turn" | "invalid_fighter"
  | "invalid_round" | "invalid_result" | "invalid_action";

export class TokuomaRuleError extends Error {
  constructor(readonly code: TokuomaRuleCode) {
    super(code);
    this.name = "TokuomaRuleError";
  }
}

function other(seat: TokuomaSeat): TokuomaSeat { return seat === 0 ? 1 : 0; }

function updatePair<T>(pair: TokuomaPair<T>, seat: TokuomaSeat, value: T): TokuomaPair<T> {
  return seat === 0 ? [value, pair[1]] : [pair[0], value];
}

function findSeat(state: TokuomaState, playerId: string | undefined): TokuomaSeat | null {
  return playerId === state.players[0].id ? 0 : playerId === state.players[1].id ? 1 : null;
}

export function dealTokuomaFighters(
  random: () => number = Math.random,
): string[] {
  let pool = tokuomaFighters.map(({ id }) => id);
  const dealt: string[] = [];
  while (dealt.length < 5) {
    const value = random();
    if (!Number.isFinite(value) || value < 0 || value >= 1) throw new TokuomaRuleError("invalid_random");
    const fighter = pool[Math.floor(value * pool.length)];
    dealt.push(fighter);
    pool = pool.filter((id) => id !== fighter && id !== exclusivePartner[fighter]);
  }
  return dealt;
}

export function createTokuomaMatch(
  entries: TokuomaPair<TokuomaEntry>,
  random: () => number = Math.random,
): TokuomaState {
  if (!Array.isArray(entries) || entries.length !== 2 ||
      Array.from(entries).some((entry) => !entry || typeof entry.id !== "string" || !entry.id.trim()) ||
      entries[0].id === entries[1].id) {
    throw new TokuomaRuleError("invalid_players");
  }
  const createPlayer = ({ id }: TokuomaEntry): TokuomaPlayer => ({
    id, dealt: dealTokuomaFighters(random), draft: null, active: null, stocks: 0, used: [], losses: 0,
  });
  return {
    phase: "draft", players: [createPlayer(entries[0]), createPlayer(entries[1])],
    round: 1, pendingPlayer: null, winner: null, history: [],
  };
}

function startFighter(player: TokuomaPlayer, fighter: string): TokuomaPlayer {
  return { ...player, active: fighter, stocks: 3, used: [...player.used, fighter] };
}

export function applyTokuomaAction(
  state: TokuomaState,
  actorId: string,
  action: TokuomaAction,
): TokuomaState {
  const seat = findSeat(state, actorId);
  if (seat === null) throw new TokuomaRuleError("not_player");
  if (!action || typeof action !== "object") throw new TokuomaRuleError("invalid_action");

  switch (action.type) {
    case "lockDraft": {
      if (state.phase !== "draft") throw new TokuomaRuleError("wrong_phase");
      const player = state.players[seat];
      const fighters = action.fighters;
      if (!Array.isArray(fighters) || fighters.length !== 3 || new Set(fighters).size !== 3 ||
          !Array.from(fighters).every((id) => player.dealt.includes(id))) {
        throw new TokuomaRuleError("invalid_draft");
      }
      const [lead, second, third] = fighters;
      const reservePair = player.dealt.indexOf(second) < player.dealt.indexOf(third)
        ? [second, third] : [third, second];
      const players = updatePair(state.players, seat, { ...player, draft: [lead, reservePair[0], reservePair[1]] });
      if (!players[0].draft || !players[1].draft) return { ...state, players };
      return {
        ...state, phase: "fight",
        players: [startFighter(players[0], players[0].draft[0]), startFighter(players[1], players[1].draft[0])],
      };
    }
    case "chooseSecond": {
      if (state.phase !== "chooseSecond") throw new TokuomaRuleError("wrong_phase");
      if (state.pendingPlayer !== seat) throw new TokuomaRuleError("not_your_turn");
      const player = state.players[seat];
      if (!player.draft?.slice(1).includes(action.fighter)) throw new TokuomaRuleError("invalid_fighter");
      return {
        ...state, phase: "fight", pendingPlayer: null,
        players: updatePair(state.players, seat, startFighter(player, action.fighter)),
      };
    }
    case "reportResult": {
      if (state.phase !== "fight") throw new TokuomaRuleError("wrong_phase");
      if (action.round !== state.round) throw new TokuomaRuleError("invalid_round");
      if (action.winner !== 0 && action.winner !== 1) throw new TokuomaRuleError("invalid_result");
      const loser = other(action.winner);
      const winningPlayer = state.players[action.winner];
      const losingPlayer = state.players[loser];
      const [first, second] = state.players;
      if (!first.active || !second.active || !Number.isInteger(action.stocks) ||
          action.stocks < 1 || action.stocks > winningPlayer.stocks) {
        throw new TokuomaRuleError("invalid_result");
      }
      const result: TokuomaResult = {
        round: state.round, winner: action.winner, fighters: [first.active, second.active], winnerStocks: action.stocks,
      };
      const loss: TokuomaPlayer = { ...losingPlayer, active: null, stocks: 0, losses: losingPlayer.losses + 1 };
      const players = updatePair(
        updatePair(state.players, action.winner, { ...winningPlayer, stocks: action.stocks }),
        loser, loss,
      );
      const history = [...state.history, result];
      if (loss.losses === 3) return { ...state, phase: "finished", winner: action.winner, history, players };
      const next = { ...state, round: state.round + 1, history, players };
      if (loss.losses === 1) return { ...next, phase: "chooseSecond", pendingPlayer: loser };
      const thirdFighter = loss.draft?.find((id) => !loss.used.includes(id));
      if (!thirdFighter) throw new TokuomaRuleError("invalid_fighter");
      return { ...next, players: updatePair(players, loser, startFighter(loss, thirdFighter)) };
    }
    default: throw new TokuomaRuleError("invalid_action");
  }
}

/** Return only what this authenticated player (or an anonymous spectator) may see. */
export function getTokuomaView(state: TokuomaState, viewerId?: string): TokuomaView {
  const yourSeat = findSeat(state, viewerId);
  const project = (seat: TokuomaSeat): TokuomaViewPlayer => {
    const player = state.players[seat];
    const revealed = state.phase !== "draft" || seat === yourSeat ? player.draft : null;
    return {
      dealt: [...player.dealt], locked: player.draft !== null,
      lead: revealed?.[0] ?? null, reserves: revealed ? [revealed[1], revealed[2]] : null,
      active: player.active, stocks: player.stocks, used: [...player.used], losses: player.losses,
    };
  };
  return {
    phase: state.phase, players: [project(0), project(1)], round: state.round,
    pendingPlayer: state.pendingPlayer, winner: state.winner, yourSeat,
    history: state.history.map((item) => ({ ...item, fighters: [...item.fighters] })),
  };
}
