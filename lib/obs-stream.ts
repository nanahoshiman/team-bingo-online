const roomCodePattern = /^[A-HJ-NP-Z2-9]{6}$/;
export const obsTokenPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function obsOverlayPath(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const { roomCode, mode, watchToken } = value as { roomCode?: unknown; mode?: unknown; watchToken?: unknown };
  if (mode === "tokuoma" && typeof watchToken === "string" && obsTokenPattern.test(watchToken)) return `/tokuoma/watch/${watchToken}`;
  if (typeof roomCode !== "string" || !roomCodePattern.test(roomCode)) return null;
  if (mode === "team_bingo") return `/room/${roomCode}/stream`;
  if (mode === "all_battle") return `/battle/${roomCode}/stream`;
  return null;
}
