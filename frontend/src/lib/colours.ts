/** One colour per repository, shared by the Graph, the Timeline, and the Code explorer so a repository looks the same everywhere. */
export const REPO_COLOR: Record<string, string> = { zaproxy: "#4389ff", "zap-extensions": "#e08e00", "zap-core-help": "#2f9e6f", "zap-hud": "#8e5bd0", zest: "#d94f70", "browser-extension": "#14a3b8" };
export const OTHER_REPO_COLOR = "#7e92a4";

/** Mixes a #rrggbb colour with white, by 0 (unchanged) to 1 (white), so dark text stays readable on it. */
export function tint(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${[n >> 16, (n >> 8) & 255, n & 255].map(c => Math.round(c + (255 - c) * t)).join(",")})`;
}
