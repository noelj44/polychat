// Generates the PWA icons from one SVG design (run: npm run icons).
// Output: public/icon-192.png, public/icon-512.png, public/icon-maskable-512.png,
//         public/apple-touch-icon.png, app/icon.png, app/favicon.ico
import sharp from "sharp";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Artwork in a 512 coordinate space (same as components/AppLogo.tsx).
const art = `
  <path d="M118 132h176a40 40 0 0 1 40 40v92a40 40 0 0 1-40 40h-96l-52 40v-40h-28a40 40 0 0 1-40-40v-92a40 40 0 0 1 40-40z" fill="#fff" fill-opacity=".38"/>
  <path d="M140 184h120M140 222h86" stroke="#fff" stroke-width="22" stroke-linecap="round"/>
  <path d="M218 236h176a40 40 0 0 1 40 40v84a40 40 0 0 1-40 40h-28v42l-54-42h-94a40 40 0 0 1-40-40v-84a40 40 0 0 1 40-40z" fill="#fff"/>
  <circle cx="252" cy="318" r="17" fill="#2f7cf6"/>
  <circle cx="306" cy="318" r="17" fill="#4a6ef0"/>
  <circle cx="360" cy="318" r="17" fill="#5e5ce6"/>`;

const gradient = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#3a9bff"/><stop offset="1" stop-color="#5e5ce6"/></linearGradient></defs>`;

/** rounded: transparent rounded corners ("any"); fullBleed: square ("maskable", Apple); scale: artwork size */
function svg({ rounded, scale }) {
  const bg = rounded
    ? `<rect width="512" height="512" rx="116" fill="url(#g)"/>`
    : `<rect width="512" height="512" fill="url(#g)"/>`;
  const offset = (512 - 512 * scale) / 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${gradient}${bg}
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
const fullBleed = svg({ rounded: false, scale: 0.92 });
// Maskable: keep the artwork inside the 80 % safe zone.
const maskable = svg({ rounded: false, scale: 0.72 });

await png(anyIcon, 192, "public/icon-192.png");
await png(anyIcon, 512, "public/icon-512.png");
await png(maskable, 512, "public/icon-maskable-512.png");
await png(fullBleed, 180, "public/apple-touch-icon.png"); // iOS rounds corners itself, no transparency
await png(anyIcon, 64, "app/icon.png");
await ico(anyIcon, 32, "app/favicon.ico");
