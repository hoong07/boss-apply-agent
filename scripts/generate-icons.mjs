import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const iconsDir = path.join(rootDir, 'public', 'icons');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function drawIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = size * 0.22;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;

      // Signed distance to rounded square background
      const half = size / 2 - size * 0.04;
      const cx = Math.abs(x + 0.5 - size / 2) - (half - radius);
      const cy = Math.abs(y + 0.5 - size / 2) - (half - radius);
      const outDist = Math.hypot(Math.max(cx, 0), Math.max(cy, 0)) + Math.min(Math.max(cx, cy), 0) - radius;
      const bgAlpha = clamp(0.5 - outDist, 0, 1);

      if (bgAlpha <= 0) {
        continue;
      }

      // Teal-to-emerald gradient background (#00bebd -> #0f766e)
      const t = clamp((nx * 0.45 + ny * 0.75), 0, 1);
      let r = Math.round(0 + (15 - 0) * t);
      let g = Math.round(190 + (118 - 190) * t);
      let b = Math.round(189 + (110 - 189) * t);

      // Draw crisp white stylized "B" / paper-plane bolt motif in center
      const inLeftStem = nx >= 0.27 && nx <= 0.39 && ny >= 0.24 && ny <= 0.76;
      const inTopBar = nx >= 0.27 && nx <= 0.62 && ny >= 0.24 && ny <= 0.34;
      const inMidBar = nx >= 0.27 && nx <= 0.64 && ny >= 0.45 && ny <= 0.55;
      const inBotBar = nx >= 0.27 && nx <= 0.66 && ny >= 0.66 && ny <= 0.76;
      const inTopArc = Math.hypot((nx - 0.58) / 0.14, (ny - 0.37) / 0.13) <= 1 && nx >= 0.54;
      const inBotArc = Math.hypot((nx - 0.60) / 0.16, (ny - 0.61) / 0.15) <= 1 && nx >= 0.54;
      const inTopHole = Math.hypot((nx - 0.55) / 0.065, (ny - 0.37) / 0.055) <= 1;
      const inBotHole = Math.hypot((nx - 0.57) / 0.075, (ny - 0.61) / 0.065) <= 1;

      const isGlyph =
        (inLeftStem || inTopBar || inMidBar || inBotBar || inTopArc || inBotArc) &&
        !inTopHole &&
        !inBotHole;

      if (isGlyph) {
        r = 255;
        g = 255;
        b = 255;
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = Math.round(bgAlpha * 255);
    }
  }

  return encodePng(size, size, rgba);
}

fs.mkdirSync(iconsDir, { recursive: true });
for (const size of [16, 48, 128]) {
  const filePath = path.join(iconsDir, `icon-${size}.png`);
  fs.writeFileSync(filePath, drawIcon(size));
  console.log(`Generated ${path.relative(rootDir, filePath)} (${size}x${size})`);
}
