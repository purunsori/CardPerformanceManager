/**
 * 앱 아이콘 PNG를 외부 의존성 없이 생성한다.
 * 실행: npm run icons
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function createCanvas(size) {
  return { size, data: Buffer.alloc(size * size * 4) };
}

function blendPixel(canvas, x, y, color, coverage = 1) {
  if (x < 0 || y < 0 || x >= canvas.size || y >= canvas.size) return;
  const [r, g, b, a = 255] = color;
  const alpha = (a / 255) * coverage;
  if (alpha <= 0) return;
  const offset = (y * canvas.size + x) * 4;
  const dstA = canvas.data[offset + 3] / 255;
  const outA = alpha + dstA * (1 - alpha);
  if (outA <= 0) return;
  for (let i = 0; i < 3; i += 1) {
    const src = [r, g, b][i];
    const dst = canvas.data[offset + i];
    canvas.data[offset + i] = Math.round((src * alpha + dst * dstA * (1 - alpha)) / outA);
  }
  canvas.data[offset + 3] = Math.round(outA * 255);
}

function roundedRectContains(px, py, x, y, width, height, radius) {
  if (px < x || py < y || px > x + width || py > y + height) return false;
  const r = Math.min(radius, width / 2, height / 2);
  const cx = Math.min(Math.max(px, x + r), x + width - r);
  const cy = Math.min(Math.max(py, y + r), y + height - r);
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r + 0.0001;
}

function fillRoundedRect(canvas, x, y, width, height, radius, color) {
  const samples = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
  const startX = Math.max(0, Math.floor(x) - 1);
  const endX = Math.min(canvas.size - 1, Math.ceil(x + width) + 1);
  const startY = Math.max(0, Math.floor(y) - 1);
  const endY = Math.min(canvas.size - 1, Math.ceil(y + height) + 1);
  for (let py = startY; py <= endY; py += 1) {
    for (let px = startX; px <= endX; px += 1) {
      let hits = 0;
      for (const [ox, oy] of samples) {
        if (roundedRectContains(px + ox, py + oy, x, y, width, height, radius)) hits += 1;
      }
      if (hits > 0) blendPixel(canvas, px, py, color, hits / samples.length);
    }
  }
}

function drawIcon(size, { maskable }) {
  const canvas = createCanvas(size);
  const unit = size / 100;
  const backgroundRadius = maskable ? 0 : 22 * unit;

  fillRoundedRect(canvas, 0, 0, size, size, backgroundRadius, [30, 41, 59, 255]); // slate-800

  // 카드 본체
  const cardWidth = (maskable ? 58 : 64) * unit;
  const cardHeight = (maskable ? 38 : 42) * unit;
  const cardX = (size - cardWidth) / 2;
  const cardY = (size - cardHeight) / 2 + 2 * unit;
  fillRoundedRect(canvas, cardX, cardY, cardWidth, cardHeight, 7 * unit, [248, 250, 252, 255]);

  // 카드 상단 띠
  fillRoundedRect(canvas, cardX, cardY, cardWidth, cardHeight * 0.3, 6 * unit, [99, 102, 241, 255]);

  // 실적 게이지(막대)
  const barX = cardX + 6 * unit;
  const barY = cardY + cardHeight * 0.55;
  const barW = cardWidth - 12 * unit;
  const barH = 4.5 * unit;
  fillRoundedRect(canvas, barX, barY, barW, barH, barH / 2, [203, 213, 225, 255]);
  fillRoundedRect(canvas, barX, barY, barW * 0.72, barH, barH / 2, [16, 185, 129, 255]);

  // 하단 짧은 선
  fillRoundedRect(canvas, barX, barY + 9 * unit, barW * 0.45, 3.2 * unit, 1.6 * unit, [148, 163, 184, 255]);

  return canvas;
}

const outputs = [
  { file: 'public/icons/icon-192.png', size: 192, maskable: false },
  { file: 'public/icons/icon-512.png', size: 512, maskable: false },
  { file: 'public/icons/maskable-512.png', size: 512, maskable: true },
  { file: 'public/icons/apple-touch-icon.png', size: 180, maskable: true },
];

for (const { file, size, maskable } of outputs) {
  const canvas = drawIcon(size, { maskable });
  const target = resolve(root, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, encodePng(size, size, canvas.data));
  console.log(`generated ${file} (${size}x${size})`);
}
