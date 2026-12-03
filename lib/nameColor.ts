const NAME_COLORS = ["#ff9f0a", "#30d158", "#64d2ff", "#bf5af2", "#ff6482", "#ffd60a", "#7d7aff", "#5de0c4"];

/** Stable per-sender colour for names (same palette as the chat bubbles). */
export function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return NAME_COLORS[Math.abs(h) % NAME_COLORS.length];
}
