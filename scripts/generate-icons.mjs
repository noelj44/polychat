// Generates the PWA icons from one SVG design (run: npm run icons).
// Output: public/icon-192.png, public/icon-512.png, public/icon-maskable-512.png, public/badge-96.png,
//         public/apple-touch-icon.png, app/icon.png, app/favicon.ico
import sharp from "sharp";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Turkish flag emblem in a 512 coordinate space – same geometry as lib/flagArt.ts
// (official construction sheet, G = flag height; crescent + star group centred).
const RED = "#E30A17";
const K = 480; // px per G
const GROUP_CENTER = (0.25 + 0.8208333 + 0.125 * Math.cos(Math.PI / 5)) / 2;
const x = (g) => 256 + (g - GROUP_CENTER) * K;
const STAR_R = 0.125 * K;
const STAR_INNER_R = (STAR_R * Math.cos((2 * Math.PI) / 5)) / Math.cos(Math.PI / 5);
const starPoints = Array.from({ length: 10 }, (_, i) => {
  const a = Math.PI + (i * Math.PI) / 5;
  const r = i % 2 === 0 ? STAR_R : STAR_INNER_R;
  return `${(x(0.8208333) + r * Math.cos(a)).toFixed(2)},${(256 + r * Math.sin(a)).toFixed(2)}`;
}).join(" ");
const art = `
  <circle cx="${x(0.5).toFixed(2)}" cy="256" r="${0.25 * K}" fill="#fff"/>
  <circle cx="${x(0.5625).toFixed(2)}" cy="256" r="${0.2 * K}" fill="${RED}"/>
  <polygon points="${starPoints}" fill="#fff"/>`;

/** rounded: transparent rounded corners ("any"); otherwise full-bleed square (maskable, Apple). */
function svg({ rounded, scale }) {
  const bg = rounded ? `<rect width="512" height="512" rx="116" fill="${RED}"/>` : `<rect width="512" height="512" fill="${RED}"/>`;
  const offset = (512 - 512 * scale) / 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${bg}
    <g transform="translate(${offset} ${offset}) scale(${scale})">${art}</g></svg>`);
}

async function png(svgBuf, size, file) {
  const out = path.join(root, file);
  await sharp(svgBuf, { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toFile(out);
  const meta = await sharp(out).metadata();
  console.log(`✓ ${file} ${meta.width}x${meta.height}`);
}

/** ICO container with an embedded PNG (supported by all modern browsers). */
async function ico(svgBuf, size, file) {
  const pngBuf = await sharp(svgBuf, { density: 384 }).resize(size, size).png().toBuffer();
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0);
  entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(6 + 16, 12);
  await writeFile(path.join(root, file), Buffer.concat([header, entry, pngBuf]));
  console.log(`✓ ${file} ${size}x${size}`);
}

const anyIcon = svg({ rounded: true, scale: 1 });
const fullBleed = svg({ rounded: false, scale: 1 });
// Maskable: the emblem reaches ≈0.34 of the size from the centre (0.30 at scale 0.9) – inside the 0.4 safe zone.
const maskable = svg({ rounded: false, scale: 0.9 });

await png(anyIcon, 192, "public/icon-192.png");
await png(anyIcon, 512, "public/icon-512.png");
await png(maskable, 512, "public/icon-maskable-512.png");
await png(fullBleed, 180, "public/apple-touch-icon.png"); // iOS rounds corners itself, no transparency
await png(anyIcon, 64, "app/icon.png");
// Notification badge (Android status bar): only the alpha channel is used → white emblem, transparent.
const badge = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><mask id="m"><rect width="512" height="512" fill="#000"/>
    <g transform="translate(${(512 - 512 * 1.35) / 2} ${(512 - 512 * 1.35) / 2}) scale(1.35)">
      <circle cx="${x(0.5).toFixed(2)}" cy="256" r="${0.25 * K}" fill="#fff"/>
      <circle cx="${x(0.5625).toFixed(2)}" cy="256" r="${0.2 * K}" fill="#000"/>
      <polygon points="${starPoints}" fill="#fff"/></g></mask></defs>
  <rect width="512" height="512" fill="#fff" mask="url(#m)"/></svg>`);
await png(badge, 96, "public/badge-96.png");
await ico(anyIcon, 32, "app/favicon.ico");
