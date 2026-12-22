'use strict';
// Builds the AI DG POS application icon: SVG master, PNG sizes and a multi-size Windows ICO (PNG payloads).
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const dir = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(dir, { recursive: true });

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#10233f"/>
      <stop offset="1" stop-color="#2457a6"/>
    </linearGradient>
    <linearGradient id="ring" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#7fb2ff"/>
      <stop offset="1" stop-color="#ffd27a"/>
    </linearGradient>
  </defs>
  <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#bg)"/>
  <g fill="none" stroke="url(#ring)" stroke-width="14" stroke-linecap="round" opacity="0.85">
    <path d="M58 118 H122 V146"/>
    <path d="M454 118 H390 V146"/>
    <path d="M58 402 H122 V372"/>
    <path d="M454 402 H390 V372"/>
  </g>
  <circle cx="58" cy="118" r="13" fill="#ffd27a"/>
  <circle cx="454" cy="402" r="13" fill="#7fb2ff"/>
  <text x="256" y="268" text-anchor="middle" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-weight="700" font-size="150" fill="#ffffff" letter-spacing="-4">AI</text>
  <text x="256" y="376" text-anchor="middle" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-weight="700" font-size="92" fill="#ffd27a" letter-spacing="10">DG</text>
</svg>
`;
fs.writeFileSync(path.join(dir, 'icon.svg'), svg);

async function run() {
  const png = {};
  for (const size of [16, 32, 48, 192, 256, 512]) {
    png[size] = await sharp(Buffer.from(svg)).resize(size, size).png().toBuffer();
  }
  fs.writeFileSync(path.join(dir, 'icon-192.png'), png[192]);
  fs.writeFileSync(path.join(dir, 'icon-512.png'), await sharp(Buffer.from(svg)).resize(512, 512).png().toBuffer());
  // ICO container: one header, one directory entry per image, PNG payloads (supported by Windows Vista and later).
  const sizes = [16, 32, 48, 256];
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const entries = Buffer.alloc(16 * sizes.length);
  let offset = header.length + entries.length;
  const payloads = [];
  sizes.forEach((s, i) => {
    const data = png[s];
    entries.writeUInt8(s === 256 ? 0 : s, i * 16);
    entries.writeUInt8(s === 256 ? 0 : s, i * 16 + 1);
    entries.writeUInt8(0, i * 16 + 2);
    entries.writeUInt8(0, i * 16 + 3);
    entries.writeUInt16LE(1, i * 16 + 4);
    entries.writeUInt16LE(32, i * 16 + 6);
    entries.writeUInt32LE(data.length, i * 16 + 8);
    entries.writeUInt32LE(offset, i * 16 + 12);
    offset += data.length;
    payloads.push(data);
  });
  fs.writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([header, entries, ...payloads]));
  console.log('icons written:', fs.readdirSync(dir).join(', '));
}
run().catch(e => { console.error(e); process.exit(1); });
