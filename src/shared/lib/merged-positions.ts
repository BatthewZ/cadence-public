const RANK_DIGITS = 6;

export function mergedPosition(lastInTarget: string | null | undefined, rank: number): string {
  return `${lastInTarget ?? ""}V${String(rank).padStart(RANK_DIGITS, "0")}`;
}
