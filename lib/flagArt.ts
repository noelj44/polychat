/**
 * Turkish flag emblem (crescent + star) for a 512×512 square, built from the official
 * construction sheet (G = flag height): outer crescent circle ⌀ G/2, inner circle ⌀ 2G/5
 * shifted G/16 towards the fly, star circumscribed ⌀ G/4 with one point towards the crescent.
 * The crescent+star group is centred in the square. Mirrored in scripts/generate-icons.mjs.
 */
export const FLAG_RED = "#E30A17";

const K = 480; // px per G
// Group spans x = 0.25G … 0.9219G (star tip) → centre at 0.585975G.
const GROUP_CENTER = (0.25 + 0.8208333 + 0.125 * Math.cos(Math.PI / 5)) / 2;
const x = (g: number) => 256 + (g - GROUP_CENTER) * K;
const r1 = (n: number) => Math.round(n * 100) / 100;

export const OUTER = { cx: r1(x(0.5)), cy: 256, r: 0.25 * K };
export const INNER = { cx: r1(x(0.5625)), cy: 256, r: 0.2 * K };

const STAR_CX = x(0.8208333);
const STAR_R = 0.125 * K;
const STAR_INNER_R = (STAR_R * Math.cos((2 * Math.PI) / 5)) / Math.cos(Math.PI / 5);
export const STAR_POINTS = Array.from({ length: 10 }, (_, i) => {
  const angle = Math.PI + (i * Math.PI) / 5; // first point faces the crescent (left)
  const rad = i % 2 === 0 ? STAR_R : STAR_INNER_R;
  return `${r1(STAR_CX + rad * Math.cos(angle))},${r1(256 + rad * Math.sin(angle))}`;
}).join(" ");
