import type { TokuomaView } from "@/lib/tokuoma";

export type MemberRoom = {
  code: string;
  version: number;
  players: [{ name: string }, { name: string } | null];
  yourSeat: 0 | 1;
  view: TokuomaView | null;
  streamToken: string | null;
};

export type WatchRoom = {
  code: string;
  version: number;
  players: [{ name: string }, { name: string }];
  view: TokuomaView;
};
