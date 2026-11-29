
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SOURCE_SIDEBAR_PNG = path.join(REPO_ROOT, 'build', 'installer', 'secretarea-installer-sidebar.png');
const SOURCE_INSTALLER_ICO = path.join(REPO_ROOT, 'build', 'installer', 'installer-icon.ico');
const SOURCE_LOGO_PNG = path.join(REPO_ROOT, 'public', 'img', 'logo01.png');

const GENERATED_DIR = path.join(REPO_ROOT, 'build', 'installer', '.generated');
const WINDOWS_PKG_DIR = __dirname;
const ICONS_DIR = path.join(WINDOWS_PKG_DIR, 'icons');
const SOUNDS_DIR = path.join(WINDOWS_PKG_DIR, 'sounds');
const FALLBACK_DIR = path.join(WINDOWS_PKG_DIR, 'fallback');
const TARGET_INSTALLER_ICO = path.join(WINDOWS_PKG_DIR, 'installer-icon.ico');

// ---------------------------------------------------------------------------
// Minimal zero-dependency PNG decoder (RGBA / RGB / Grayscale 8-bit)
// ---------------------------------------------------------------------------

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buffer) {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Invalid PNG signature');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks = [];
  let palette = null;
  let trns = null;

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) break;
    const chunkData = buffer.subarray(dataStart, dataEnd);

    if (type === 'IHDR') {
      width = chunkData.readUInt32BE(0);
      height = chunkData.readUInt32BE(4);
      bitDepth = chunkData[8];
      colorType = chunkData[9];
      interlace = chunkData[12];
    } else if (type === 'PLTE') {
      palette = chunkData;
    } else if (type === 'tRNS') {
      trns = chunkData;
    } else if (type === 'IDAT') {
      idatChunks.push(chunkData);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height || bitDepth !== 8 || interlace !== 0) {
    throw new Error(`Unsupported PNG format: ${width}x${height} depth=${bitDepth} colorType=${colorType} interlace=${interlace}`);
  }

  const channelsMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = channelsMap[colorType];
  if (!bpp) {
    throw new Error(`Unsupported PNG colorType=${colorType}`);
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const recon = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    const prevOut = (y - 1) * stride;

    for (let i = 0; i < stride; i++) {
      const x = raw[rowIn + i];
      const a = i >= bpp ? recon[rowOut + i - bpp] : 0;
      const b = y > 0 ? recon[prevOut + i] : 0;
      const c = (y > 0 && i >= bpp) ? recon[prevOut + i - bpp] : 0;
      let v = x;
      if (filter === 1) v = (x + a) & 0xff;
      else if (filter === 2) v = (x + b) & 0xff;
      else if (filter === 3) v = (x + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) v = (x + paethPredictor(a, b, c)) & 0xff;
      recon[rowOut + i] = v;
    }
  }

  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    if (colorType === 6) {
      const s = i * 4;
      rgba[p] = recon[s];
      rgba[p + 1] = recon[s + 1];
      rgba[p + 2] = recon[s + 2];
      rgba[p + 3] = recon[s + 3];
    } else if (colorType === 2) {
      const s = i * 3;
      rgba[p] = recon[s];
      rgba[p + 1] = recon[s + 1];
      rgba[p + 2] = recon[s + 2];
      rgba[p + 3] = 255;
    } else if (colorType === 0) {
      const g = recon[i];
      rgba[p] = g;
      rgba[p + 1] = g;
      rgba[p + 2] = g;
      rgba[p + 3] = 255;
    } else if (colorType === 4) {
      const s = i * 2;
      const g = recon[s];
      rgba[p] = g;
      rgba[p + 1] = g;
      rgba[p + 2] = g;
      rgba[p + 3] = recon[s + 1];
    } else if (colorType === 3 && palette) {
      const idx = recon[i];
      rgba[p] = palette[idx * 3] || 0;
      rgba[p + 1] = palette[idx * 3 + 1] || 0;
      rgba[p + 2] = palette[idx * 3 + 2] || 0;
      rgba[p + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }

  return { width, height, rgba };
}

// ---------------------------------------------------------------------------
// Minimal zero-dependency PNG encoder (RGBA 8-bit)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rawStride = width * 4 + 1;
  const raw = Buffer.alloc(rawStride * height);
  for (let y = 0; y < height; y++) {
    raw[y * rawStride] = 0;
    rgba.copy(raw, y * rawStride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// High-quality proportional cover scaler & 24-bit BMP writer
// ---------------------------------------------------------------------------

function resizeCoverRgba(src, targetW, targetH, bg = [9, 11, 24]) {
  const scale = Math.max(targetW / src.width, targetH / src.height);
  const scaledW = src.width * scale;
  const scaledH = src.height * scale;
  const offsetX = (scaledW - targetW) * 0.5;
  const offsetY = (scaledH - targetH) * 0.28;

  const out = Buffer.alloc(targetW * targetH * 4);
  for (let dy = 0; dy < targetH; dy++) {
    const syFloat = (dy + offsetY) / scale;
    const y0 = Math.max(0, Math.min(src.height - 1, Math.floor(syFloat)));
    const y1 = Math.max(0, Math.min(src.height - 1, y0 + 1));
    const wy = syFloat - y0;

    for (let dx = 0; dx < targetW; dx++) {
      const sxFloat = (dx + offsetX) / scale;
      const x0 = Math.max(0, Math.min(src.width - 1, Math.floor(sxFloat)));
      const x1 = Math.max(0, Math.min(src.width - 1, x0 + 1));
      const wx = sxFloat - x0;

      const i00 = (y0 * src.width + x0) * 4;
      const i10 = (y0 * src.width + x1) * 4;
      const i01 = (y1 * src.width + x0) * 4;
      const i11 = (y1 * src.width + x1) * 4;

      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;

      const a = (src.rgba[i00 + 3] * w00 + src.rgba[i10 + 3] * w10 + src.rgba[i01 + 3] * w01 + src.rgba[i11 + 3] * w11) / 255;
      const r = src.rgba[i00] * w00 + src.rgba[i10] * w10 + src.rgba[i01] * w01 + src.rgba[i11] * w11;
      const g = src.rgba[i00 + 1] * w00 + src.rgba[i10 + 1] * w10 + src.rgba[i01 + 1] * w01 + src.rgba[i11 + 1] * w11;
      const b = src.rgba[i00 + 2] * w00 + src.rgba[i10 + 2] * w10 + src.rgba[i01 + 2] * w01 + src.rgba[i11 + 2] * w11;

      const dstIdx = (dy * targetW + dx) * 4;
      out[dstIdx] = Math.round(r * a + bg[0] * (1 - a));
      out[dstIdx + 1] = Math.round(g * a + bg[1] * (1 - a));
      out[dstIdx + 2] = Math.round(b * a + bg[2] * (1 - a));
      out[dstIdx + 3] = 255;
    }
  }
  return { width: targetW, height: targetH, rgba: out };
}

function encodeBmp24(width, height, rgba) {
  const rowBytes = width * 3;
  const rowStride = (rowBytes + 3) & ~3;
  const pixelSize = rowStride * height;
  const fileSize = 54 + pixelSize;
  const buf = Buffer.alloc(fileSize);

  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(0, 30);
  buf.writeUInt32LE(pixelSize, 34);
  buf.writeInt32LE(3780, 38);
  buf.writeInt32LE(3780, 42);

  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * width * 4;
    const dstRow = 54 + y * rowStride;
    for (let x = 0; x < width; x++) {
      const s = srcRow + x * 4;
      const d = dstRow + x * 3;
      buf[d] = rgba[s + 2];
      buf[d + 1] = rgba[s + 1];
      buf[d + 2] = rgba[s];
    }
  }
  return buf;
}

// ---------------------------------------------------------------------------
// Anti-aliased SDF renderer & multi-size RGBA .ico builder
// ---------------------------------------------------------------------------

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function sdRoundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay || 1e-6));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function sdTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const e0x = bx - ax, e0y = by - ay;
  const e1x = cx - bx, e1y = cy - by;
  const e2x = ax - cx, e2y = ay - cy;
  const v0x = px - ax, v0y = py - ay;
  const v1x = px - bx, v1y = py - by;
  const v2x = px - cx, v2y = py - cy;

  const pq0t = clamp01((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y));
  const pq1t = clamp01((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y));
  const pq2t = clamp01((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y));

  const d0 = Math.hypot(v0x - e0x * pq0t, v0y - e0y * pq0t);
  const d1 = Math.hypot(v1x - e1x * pq1t, v1y - e1y * pq1t);
  const d2 = Math.hypot(v2x - e2x * pq2t, v2y - pq2t * 0 - e2y * pq2t);

  const c0 = v0x * e0y - v0y * e0x;
  const c1 = v1x * e1y - v1y * e1x;
  const c2 = v2x * e2y - v2y * e2x;

  const d = Math.min(d0, d1, d2);
  const inside = (c0 >= 0 && c1 >= 0 && c2 >= 0) || (c0 <= 0 && c1 <= 0 && c2 <= 0);
  return inside ? -d : d;
}

const C_BG = [23, 27, 43];
const C_DEEP = [9, 11, 24];
const C_PURPLE = [112, 0, 255];
const C_VIOLET = [181, 44, 255];
const C_GOLD = [255, 192, 0];
const C_TEXT = [245, 243, 255];

function blendOver(dst, srcRgb, alpha) {
  const a = clamp01(alpha);
  dst[0] = dst[0] * (1 - a) + srcRgb[0] * a;
  dst[1] = dst[1] * (1 - a) + srcRgb[1] * a;
  dst[2] = dst[2] * (1 - a) + srcRgb[2] * a;
  dst[3] = Math.min(255, dst[3] + (255 - dst[3]) * a);
}

function renderCustomIconFrame(kind, size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.35 / size;

  for (let py = 0; py < size; py++) {
    const y = (py + 0.5) / size;
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) / size;
      const u = x * 2 - 1;
      const v = y * 2 - 1;

      const tileSd = sdRoundedRect(u, v, 0, 0, 0.88, 0.88, 0.28);
      const tileAlpha = 1 - smoothstep(-aa, aa, tileSd);

      const pixel = [0, 0, 0, 0];
      if (tileAlpha > 0.001) {
        const tGrad = clamp01((v + 1) * 0.5);
        const baseColor = [
          C_BG[0] * (1 - tGrad * 0.45) + C_DEEP[0] * (tGrad * 0.45),
          C_BG[1] * (1 - tGrad * 0.45) + C_DEEP[1] * (tGrad * 0.45),
          C_BG[2] * (1 - tGrad * 0.45) + C_DEEP[2] * (tGrad * 0.45),
        ];
        const glow = clamp01(1 - Math.hypot(u, v + 0.45) / 1.25) * 0.22;
        baseColor[0] = baseColor[0] * (1 - glow) + C_PURPLE[0] * glow;
        baseColor[1] = baseColor[1] * (1 - glow) + C_PURPLE[1] * glow;
        baseColor[2] = baseColor[2] * (1 - glow) + C_PURPLE[2] * glow;

        pixel[0] = baseColor[0];
        pixel[1] = baseColor[1];
        pixel[2] = baseColor[2];
        pixel[3] = tileAlpha * 255;

        const rimSd = Math.abs(tileSd + 0.045) - 0.045;
        const rimAlpha = (1 - smoothstep(-aa, aa, rimSd)) * tileAlpha;
        const rimGrad = clamp01((u + v + 2) * 0.25);
        const rimCol = [
          C_VIOLET[0] * (1 - rimGrad) + C_PURPLE[0] * rimGrad,
          C_VIOLET[1] * (1 - rimGrad) + C_PURPLE[1] * rimGrad,
          C_VIOLET[2] * (1 - rimGrad) + C_PURPLE[2] * rimGrad,
        ];
        blendOver(pixel, rimCol, rimAlpha * 0.95);

        if (kind === 'welcome') {
          const base = sdRoundedRect(u, v, 0, 0.34, 0.46, 0.10, 0.04);
          const left = sdTriangle(u, v, -0.46, 0.28, -0.52, -0.28, -0.14, 0.20);
          const mid = sdTriangle(u, v, -0.24, 0.24, 0.0, -0.44, 0.24, 0.24);
          const right = sdTriangle(u, v, 0.14, 0.20, 0.52, -0.28, 0.46, 0.28);
          const crown = Math.min(base, left, mid, right);
          const gem = sdCircle(u, v, 0, 0.05, 0.085);
          blendOver(pixel, C_GOLD, (1 - smoothstep(-aa, aa, crown)) * tileAlpha);
          blendOver(pixel, C_VIOLET, (1 - smoothstep(-aa, aa, gem)) * tileAlpha);
        } else if (kind === 'install') {
          const box = sdRoundedRect(u, v, 0, 0.26, 0.46, 0.22, 0.08);
          const shaft = sdSegment(u, v, 0, -0.46, 0, 0.12) - 0.075;
          const head = sdTriangle(u, v, -0.26, -0.02, 0.26, -0.02, 0, 0.28);
          blendOver(pixel, C_TEXT, (1 - smoothstep(-aa, aa, Math.min(box, shaft))) * tileAlpha);
          blendOver(pixel, C_GOLD, (1 - smoothstep(-aa, aa, head)) * tileAlpha);
        } else if (kind === 'progress') {
          const ring = Math.abs(sdCircle(u, v, 0, 0, 0.52)) - 0.065;
          const bolt1 = sdTriangle(u, v, 0.08, -0.44, -0.26, 0.05, 0.06, 0.05);
          const bolt2 = sdTriangle(u, v, -0.06, -0.05, 0.26, -0.05, -0.08, 0.44);
          blendOver(pixel, C_VIOLET, (1 - smoothstep(-aa, aa, ring)) * tileAlpha * 0.9);
          blendOver(pixel, C_GOLD, (1 - smoothstep(-aa, aa, Math.min(bolt1, bolt2))) * tileAlpha);
        } else if (kind === 'completion') {
          const ring = sdCircle(u, v, 0, 0, 0.52);
          const ringStroke = Math.abs(ring) - 0.065;
          const c1 = sdSegment(u, v, -0.26, 0.03, -0.05, 0.24) - 0.075;
          const c2 = sdSegment(u, v, -0.05, 0.24, 0.30, -0.22) - 0.075;
          blendOver(pixel, C_GOLD, (1 - smoothstep(-aa, aa, ringStroke)) * tileAlpha);
          blendOver(pixel, C_TEXT, (1 - smoothstep(-aa, aa, Math.min(c1, c2))) * tileAlpha);
        } else if (kind === 'launcher') {
          const body = sdRoundedRect(u, v, 0, -0.02, 0.42, 0.26, 0.18);
          const gripL = sdCircle(u, v, -0.34, 0.16, 0.21);
          const gripR = sdCircle(u, v, 0.34, 0.16, 0.21);
          const shell = Math.min(body, gripL, gripR);
          const dpadH = sdRoundedRect(u, v, -0.24, -0.02, 0.12, 0.04, 0.015);
          const dpadV = sdRoundedRect(u, v, -0.24, -0.02, 0.04, 0.12, 0.015);
          const btn1 = sdCircle(u, v, 0.28, -0.08, 0.06);
          const btn2 = sdCircle(u, v, 0.18, 0.05, 0.06);
          blendOver(pixel, C_TEXT, (1 - smoothstep(-aa, aa, shell)) * tileAlpha);
          blendOver(pixel, C_PURPLE, (1 - smoothstep(-aa, aa, Math.min(dpadH, dpadV))) * tileAlpha);
          blendOver(pixel, C_GOLD, (1 - smoothstep(-aa, aa, Math.min(btn1, btn2))) * tileAlpha);
        } else if (kind === 'downloads') {
          const shaft = sdSegment(u, v, 0, -0.44, 0, 0.10) - 0.08;
          const head = sdTriangle(u, v, -0.28, -0.04, 0.28, -0.04, 0, 0.26);
          const trayB = sdSegment(u, v, -0.42, 0.42, 0.42, 0.42) - 0.06;
          const trayL = sdSegment(u, v, -0.42, 0.24, -0.42, 0.42) - 0.06;
          const trayR = sdSegment(u, v, 0.42, 0.24, 0.42, 0.42) - 0.06;
          blendOver(pixel, C_VIOLET, (1 - smoothstep(-aa, aa, Math.min(shaft, head))) * tileAlpha);
          blendOver(pixel, C_GOLD, (1 - smoothstep(-aa, aa, Math.min(trayB, trayL, trayR))) * tileAlpha);
        } else if (kind === 'hardware') {
          const chip = sdRoundedRect(u, v, 0, 0, 0.34, 0.34, 0.08);
          const core = sdRoundedRect(u, v, 0, 0, 0.17, 0.17, 0.04);
          let pins = 999;
          for (const offset of [-0.20, 0, 0.20]) {
            pins = Math.min(
              pins,
              sdSegment(u, v, offset, -0.52, offset, -0.34) - 0.04,
              sdSegment(u, v, offset, 0.34, offset, 0.52) - 0.04,
              sdSegment(u, v, -0.52, offset, -0.34, offset) - 0.04,
              sdSegment(u, v, 0.34, offset, 0.52, offset) - 0.04,
            );
          }
          blendOver(pixel, C_TEXT, (1 - smoothstep(-aa, aa, pins)) * tileAlpha);
          blendOver(pixel, C_VIOLET, (1 - smoothstep(-aa, aa, chip)) * tileAlpha);
          blendOver(pixel, C_GOLD, (1 - smoothstep(-aa, aa, core)) * tileAlpha);
        } else if (kind === 'performance') {
          const arcRing = Math.max(Math.abs(sdCircle(u, v, 0, 0.08, 0.46)) - 0.075, v - 0.24);
          const needle = sdSegment(u, v, 0, 0.14, 0.30, -0.22) - 0.055;
          const hub = sdCircle(u, v, 0, 0.14, 0.11);
          blendOver(pixel, C_VIOLET, (1 - smoothstep(-aa, aa, arcRing)) * tileAlpha);
          blendOver(pixel, C_GOLD, (1 - smoothstep(-aa, aa, Math.min(needle, hub))) * tileAlpha);
        } else if (kind === 'updates') {
          const arcTop = Math.max(Math.abs(sdCircle(u, v, 0, 0, 0.42)) - 0.07, v + 0.04);
          const arcBot = Math.max(Math.abs(sdCircle(u, v, 0, 0, 0.42)) - 0.07, -v + 0.04);
          const arrTop = sdTriangle(u, v, 0.26, -0.22, 0.54, -0.02, 0.26, 0.06);
          const arrBot = sdTriangle(u, v, -0.26, 0.22, -0.54, 0.02, -0.26, -0.06);
          blendOver(pixel, C_TEXT, (1 - smoothstep(-aa, aa, Math.min(arcTop, arrTop))) * tileAlpha);
          blendOver(pixel, C_GOLD, (1 - smoothstep(-aa, aa, Math.min(arcBot, arrBot))) * tileAlpha);
        } else if (kind === 'settings') {
          const outerRing = Math.abs(sdCircle(u, v, 0, 0, 0.33)) - 0.10;
          let teeth = outerRing;
          for (let k = 0; k < 8; k++) {
            const ang = (k * Math.PI) / 4;
            const tx = Math.cos(ang) * 0.45;
            const ty = Math.sin(ang) * 0.45;
            teeth = Math.min(teeth, sdCircle(u, v, tx, ty, 0.085));
          }
          const hole = sdCircle(u, v, 0, 0, 0.15);
          blendOver(pixel, C_TEXT, (1 - smoothstep(-aa, aa, teeth)) * tileAlpha);
          blendOver(pixel, C_DEEP, (1 - smoothstep(-aa, aa, hole)) * tileAlpha);
          blendOver(pixel, C_GOLD, (1 - smoothstep(-aa, aa, Math.abs(hole) - 0.035)) * tileAlpha);
        }
      }

      const idx = (py * size + px) * 4;
      rgba[idx] = Math.round(clamp01(pixel[0] / 255) * 255);
      rgba[idx + 1] = Math.round(clamp01(pixel[1] / 255) * 255);
      rgba[idx + 2] = Math.round(clamp01(pixel[2] / 255) * 255);
      rgba[idx + 3] = Math.round(clamp01(pixel[3] / 255) * 255);
    }
  }
  return rgba;
}

function encodeIcoFrames(frames) {
  const headerSize = 6 + frames.length * 16;
  const parts = [];
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  parts.push(header);

  const imageBuffers = [];
  let offset = headerSize;

  for (const frame of frames) {
    const { size, rgba } = frame;
    const andRowBytes = ((Math.ceil(size / 8) + 3) & ~3);
    const xorSize = size * size * 4;
    const andSize = andRowBytes * size;
    const dib = Buffer.alloc(40 + xorSize + andSize);

    dib.writeUInt32LE(40, 0);
    dib.writeInt32LE(size, 4);
    dib.writeInt32LE(size * 2, 8);
    dib.writeUInt16LE(1, 12);
    dib.writeUInt16LE(32, 14);
    dib.writeUInt32LE(0, 16);
    dib.writeUInt32LE(xorSize + andSize, 20);

    for (let y = 0; y < size; y++) {
      const srcY = size - 1 - y;
      for (let x = 0; x < size; x++) {
        const s = (srcY * size + x) * 4;
        const d = 40 + (y * size + x) * 4;
        dib[d] = rgba[s + 2];
        dib[d + 1] = rgba[s + 1];
        dib[d + 2] = rgba[s];
        dib[d + 3] = rgba[s + 3];

        if (rgba[s + 3] < 16) {
          const byteIdx = 40 + xorSize + y * andRowBytes + (x >> 3);
          dib[byteIdx] |= (0x80 >> (x & 7));
        }
      }
    }

    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(dib.length, 8);
    entry.writeUInt32LE(offset, 12);

    parts.push(entry);
    imageBuffers.push(dib);
    offset += dib.length;
  }

  return Buffer.concat([...parts, ...imageBuffers]);
}

function buildMultiResIcon(kind) {
  const sizes = [16, 24, 32, 48, 64];
  const frames = sizes.map((size) => ({ size, rgba: renderCustomIconFrame(kind, size) }));
  return encodeIcoFrames(frames);
}

// ---------------------------------------------------------------------------
// Clean fallback sidebar artwork builder
// ---------------------------------------------------------------------------

function buildFallbackSidebar(width, height) {
  const rgba = Buffer.alloc(width * height * 4);
  let logo = null;
  if (fs.existsSync(SOURCE_LOGO_PNG)) {
    try {
      logo = decodePng(fs.readFileSync(SOURCE_LOGO_PNG));
    } catch {
      logo = null;
    }
  }

  for (let py = 0; py < height; py++) {
    const ny = py / height;
    for (let px = 0; px < width; px++) {
      const nx = px / width;
      const distCenter = Math.hypot((nx - 0.5) * 1.15, ny - 0.40);
      const mist = clamp01(1 - distCenter / 0.72);
      const r = Math.round(C_DEEP[0] + mist * 66 + (px >= width - 2 ? 112 : 0));
      const g = Math.round(C_DEEP[1] + mist * 12);
      const b = Math.round(C_DEEP[2] + mist * 135 + (px >= width - 2 ? 120 : 0));

      const idx = (py * width + px) * 4;
      rgba[idx] = Math.min(255, r);
      rgba[idx + 1] = Math.min(255, g);
      rgba[idx + 2] = Math.min(255, b);
      rgba[idx + 3] = 255;
    }
  }

  if (logo) {
    const badgeSize = Math.round(width * 0.62);
    const startX = Math.round((width - badgeSize) * 0.5);
    const startY = Math.round(height * 0.24);
    for (let dy = 0; dy < badgeSize; dy++) {
      const sy = Math.min(logo.height - 1, Math.floor((dy / badgeSize) * logo.height));
      for (let dx = 0; dx < badgeSize; dx++) {
        const sx = Math.min(logo.width - 1, Math.floor((dx / badgeSize) * logo.width));
        const u = (dx / badgeSize) * 2 - 1;
        const v = (dy / badgeSize) * 2 - 1;
        const circleDist = Math.hypot(u, v);
        if (circleDist > 0.96) continue;

        const si = (sy * logo.width + sx) * 4;
        const di = ((startY + dy) * width + (startX + dx)) * 4;
        if (circleDist > 0.89) {
          rgba[di] = C_GOLD[0];
          rgba[di + 1] = C_GOLD[1];
          rgba[di + 2] = C_GOLD[2];
        } else {
          const alpha = logo.rgba[si + 3] / 255;
          rgba[di] = Math.round(logo.rgba[si] * alpha + rgba[di] * (1 - alpha));
          rgba[di + 1] = Math.round(logo.rgba[si + 1] * alpha + rgba[di + 1] * (1 - alpha));
          rgba[di + 2] = Math.round(logo.rgba[si + 2] * alpha + rgba[di + 2] * (1 - alpha));
        }
      }
    }
  }

  const barY = Math.round(height * 0.78);
  const barPad = Math.round(width * 0.20);
  for (let y = barY; y < barY + 3 && y < height; y++) {
    for (let x = barPad; x < width - barPad; x++) {
      const idx = (y * width + x) * 4;
      rgba[idx] = C_GOLD[0];
      rgba[idx + 1] = C_GOLD[1];
      rgba[idx + 2] = C_GOLD[2];
    }
  }

  return { width, height, rgba };
}

// ---------------------------------------------------------------------------
// Minimal soft PCM WAV synthesizer
// ---------------------------------------------------------------------------

function encodeWavPcm16(samples, sampleRate = 44100) {
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return buf;
}

function generateSoundWav(kind) {
  if (kind === 'click') {
    const sampleRate = 44100;
    const len = Math.floor(sampleRate * 0.038);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const attack = Math.min(1, t / 0.0018);
      const decaySnap = Math.exp(-t * 165);
      const decayTail = Math.exp(-t * 72);
      const snap = Math.sin(2 * Math.PI * (1420 - t * 24000) * t) * decaySnap * 0.065;
      const body = Math.sin(2 * Math.PI * 860 * t) * decayTail * 0.055;
      out[i] = (snap + body) * attack;
    }
    return encodeWavPcm16(out, sampleRate);
  }

  if (kind === 'ambient') {
    // Calm, warm, seamless-looping cosmic synth pad + soft harmonic chimes (12.0s @ 22050Hz)
    const sampleRate = 22050;
    const durationSec = 12.0;
    const len = Math.floor(sampleRate * durationSec);
    const out = new Float32Array(len);

    // 4-chord warm progression (Cmaj9 -> Am9 -> Fmaj9 -> G6), 3 seconds each
    const chords = [
      [130.81, 196.0, 246.94, 293.66, 329.63], // C3 G3 B3 D4 E4
      [110.0, 164.81, 220.0, 246.94, 261.63],  // A2 E3 A3 B3 C4
      [87.31, 174.61, 220.0, 261.63, 329.63],  // F2 F3 A3 C4 E4
      [98.0, 146.83, 196.0, 246.94, 329.63],   // G2 D3 G3 B3 E4
    ];

    const bellTimes = [0.4, 2.2, 3.5, 5.4, 6.7, 8.6, 9.8];
    const bellFreqs = [659.25, 587.33, 523.25, 659.25, 440.0, 587.33, 783.99];

    const fadeSec = 0.75;
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const chordPos = t / 3.0;
      const idxA = Math.floor(chordPos) % chords.length;
      const idxB = (idxA + 1) % chords.length;
      const localT = chordPos - Math.floor(chordPos);
      // Smooth crossfade between chords over the final 1.1s of each 3s bar
      const xf = localT > 1.9 / 3.0 ? smoothstep(1.9 / 3.0, 1.0, localT) : 0;

      const padMotion = 0.85 + 0.15 * Math.sin(2 * Math.PI * (t / 6.0));
      let padSample = 0;
      const cA = chords[idxA];
      const cB = chords[idxB];
      for (let voice = 0; voice < 5; voice++) {
        const w = voice === 0 ? 0.34 : voice < 3 ? 0.22 : 0.14;
        const sA = Math.sin(2 * Math.PI * cA[voice] * t) + 0.18 * Math.sin(2 * Math.PI * (cA[voice] * 2) * t);
        const sB = Math.sin(2 * Math.PI * cB[voice] * t) + 0.18 * Math.sin(2 * Math.PI * (cB[voice] * 2) * t);
        padSample += (sA * (1 - xf) + sB * xf) * w;
      }
      padSample *= 0.055 * padMotion;

      // Gentle cosmic shimmer bells
      let bellSample = 0;
      for (let b = 0; b < bellTimes.length; b++) {
        const dt = t - bellTimes[b];
        if (dt >= 0 && dt < 2.4) {
          const bEnv = Math.min(1, dt / 0.03) * Math.exp(-dt * 2.2);
          bellSample += Math.sin(2 * Math.PI * bellFreqs[b] * dt) * bEnv * 0.022;
        }
      }

      // Cross-fade loop edges seamlessly
      let loopGain = 1.0;
      if (t < fadeSec) loopGain = t / fadeSec;
      else if (durationSec - t < fadeSec) loopGain = (durationSec - t) / fadeSec;

      out[i] = (padSample + bellSample) * loopGain;
    }

    // Wrap-blend first/last 0.75s so repeat has zero seam
    const fadeSamples = Math.floor(sampleRate * fadeSec);
    const seamless = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      seamless[i] = out[i];
    }
    for (let i = 0; i < fadeSamples; i++) {
      const alpha = i / fadeSamples;
      const tailIdx = len - fadeSamples + i;
      const mixed = out[i] * alpha + out[tailIdx] * (1 - alpha);
      seamless[i] = mixed;
      seamless[tailIdx] = mixed;
    }
    return encodeWavPcm16(seamless, sampleRate);
  }

  const sampleRate = 44100;
  if (kind === 'step') {
    const len = Math.floor(sampleRate * 0.065);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const env = Math.sin(Math.min(1, t / 0.008) * (Math.PI / 2)) * Math.exp(-t * 48);
      out[i] = (Math.sin(2 * Math.PI * 520 * t) * 0.65 + Math.sin(2 * Math.PI * 1040 * t) * 0.25) * env * 0.09;
    }
    return encodeWavPcm16(out, sampleRate);
  }

  const len = Math.floor(sampleRate * 0.34);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const n1Env = Math.min(1, t / 0.012) * Math.exp(-t * 9);
    const t2 = Math.max(0, t - 0.075);
    const n2Env = t >= 0.075 ? Math.min(1, t2 / 0.014) * Math.exp(-t2 * 7.5) : 0;
    const tone1 = Math.sin(2 * Math.PI * 440 * t) * n1Env * 0.09;
    const tone2 = (Math.sin(2 * Math.PI * 659.25 * t2) * 0.75 + Math.sin(2 * Math.PI * 880 * t2) * 0.25) * n2Env * 0.11;
    out[i] = tone1 + tone2;
  }
  return encodeWavPcm16(out, sampleRate);
}

// ---------------------------------------------------------------------------
// Modern macOS DMG Background Renderer (660x420 @1x & 1320x840 @2x)
// Matches Windows installer dark purple/gold aesthetic
// ---------------------------------------------------------------------------

function buildMacDmgBackground(scale = 1) {
  const width = 660 * scale;
  const height = 420 * scale;
  const rgba = Buffer.alloc(width * height * 4);
  const aa = 1.5 / Math.min(width, height);

  let logo = null;
  if (fs.existsSync(SOURCE_LOGO_PNG)) {
    try {
      logo = decodePng(fs.readFileSync(SOURCE_LOGO_PNG));
    } catch {
      logo = null;
    }
  }

  for (let py = 0; py < height; py++) {
    const ny = py / height;
    const v = ny * 2 - 1;
    for (let px = 0; px < width; px++) {
      const nx = px / width;
      const u = nx * 2 - 1;

      const topMist = clamp01(1 - Math.hypot(nx - 0.5, (ny - 0.15) * 1.45) / 0.65);
      const leftGlow = clamp01(1 - Math.hypot((nx - 0.265) * 1.3, (ny - 0.58) * 1.4) / 0.36);
      const rightGlow = clamp01(1 - Math.hypot((nx - 0.735) * 1.3, (ny - 0.58) * 1.4) / 0.36);
      const glow = clamp01(topMist * 0.55 + Math.max(leftGlow, rightGlow) * 0.28);

      const pxBuf = [
        C_DEEP[0] + glow * 58,
        C_DEEP[1] + glow * 10,
        C_DEEP[2] + glow * 124,
        255,
      ];

      // Subtle top gold accent line
      if (py >= Math.round(height * 0.025) && py < Math.round(height * 0.032) && nx > 0.12 && nx < 0.88) {
        const lineFade = 1 - Math.abs(nx - 0.5) / 0.38;
        blendOver(pxBuf, C_GOLD, clamp01(lineFade * 1.4) * 0.85);
      }

      // Left & Right rounded drop-zone cards matching dmg icon coords (175,245) & (485,245)
      const cardCenters = [-0.47, 0.47];
      for (const cx of cardCenters) {
        const cardSd = sdRoundedRect(u, v, cx, 0.165, 0.255, 0.42, 0.055);
        const cardAlpha = 1 - smoothstep(-aa, aa, cardSd);
        if (cardAlpha > 0.001) {
          blendOver(pxBuf, C_BG, cardAlpha * 0.85);
          const rimSd = Math.abs(cardSd + 0.005) - 0.0045;
          const rimAlpha = 1 - smoothstep(-aa, aa, rimSd);
          blendOver(pxBuf, cx < 0 ? C_VIOLET : C_GOLD, rimAlpha * 0.90);
        }
      }

      // Central glowing drag-to-install arrow (left -> right) aligned with card centers
      const normY = (ny - 0.5825) * (height / width) * 2;
      const normX = (nx - 0.5) * 2;
      const shaft = sdSegment(normX, normY, -0.105, 0, 0.065, 0) - 0.016;
      const head = sdTriangle(normX, normY, 0.042, -0.056, 0.042, 0.056, 0.125, 0);
      const arrowSd = Math.min(shaft, head);
      const arrowGlow = clamp01(1 - Math.max(0, arrowSd) / 0.06) * 0.48;
      if (arrowGlow > 0.001) {
        blendOver(pxBuf, C_VIOLET, arrowGlow);
      }
      const arrowAlpha = 1 - smoothstep(-aa * 1.4, aa * 1.4, arrowSd);
      if (arrowAlpha > 0.001) {
        blendOver(pxBuf, C_GOLD, arrowAlpha);
      }

      const idx = (py * width + px) * 4;
      rgba[idx] = Math.round(clamp01(pxBuf[0] / 255) * 255);
      rgba[idx + 1] = Math.round(clamp01(pxBuf[1] / 255) * 255);
      rgba[idx + 2] = Math.round(clamp01(pxBuf[2] / 255) * 255);
      rgba[idx + 3] = 255;
    }
  }

  // Composite SecretArea emblem cleanly at top center
  if (logo) {
    const badgeSize = 68 * scale;
    const startX = Math.round((width - badgeSize) * 0.5);
    const startY = Math.round(height * 0.10);
    for (let dy = 0; dy < badgeSize; dy++) {
      const sy = Math.min(logo.height - 1, Math.floor((dy / badgeSize) * logo.height));
      for (let dx = 0; dx < badgeSize; dx++) {
        const sx = Math.min(logo.width - 1, Math.floor((dx / badgeSize) * logo.width));
        const u = (dx / badgeSize) * 2 - 1;
        const v = (dy / badgeSize) * 2 - 1;
        const dist = Math.hypot(u, v);
        if (dist > 0.98) continue;

        const si = (sy * logo.width + sx) * 4;
        const di = ((startY + dy) * width + (startX + dx)) * 4;
        if (dist > 0.90) {
          rgba[di] = C_GOLD[0];
          rgba[di + 1] = C_GOLD[1];
          rgba[di + 2] = C_GOLD[2];
        } else {
          const alpha = logo.rgba[si + 3] / 255;
          rgba[di] = Math.round(logo.rgba[si] * alpha + rgba[di] * (1 - alpha));
          rgba[di + 1] = Math.round(logo.rgba[si + 1] * alpha + rgba[di + 1] * (1 - alpha));
          rgba[di + 2] = Math.round(logo.rgba[si + 2] * alpha + rgba[di + 2] * (1 - alpha));
        }
      }
    }
  }

  return { width, height, rgba };
}

// ---------------------------------------------------------------------------
// Main asset preparation entrypoint
// ---------------------------------------------------------------------------

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function prepareMacDmgAssets(options = {}) {
  const macDir = path.join(REPO_ROOT, 'packaging', 'mac');
  ensureDir(macDir);
  const bg1xPath = path.join(macDir, 'dmg-background.png');
  const bg2xPath = path.join(macDir, 'dmg-background@2x.png');

  const bg1x = buildMacDmgBackground(1);
  const bg2x = buildMacDmgBackground(2);
  fs.writeFileSync(bg1xPath, encodePngRgba(bg1x.width, bg1x.height, bg1x.rgba));
  fs.writeFileSync(bg2xPath, encodePngRgba(bg2x.width, bg2x.height, bg2x.rgba));
  if (!options.quiet) {
    console.log(`[SecretArea Installer] Prepared macOS Retina DMG background assets in ${path.relative(REPO_ROOT, macDir)}`);
  }
  return { bg1xPath, bg2xPath };
}

function prepareInstallerAssets(options = {}) {
  const sourceSidebarPath = options.sourceSidebarPath || SOURCE_SIDEBAR_PNG;
  const sourceIcoPath = options.sourceIcoPath || SOURCE_INSTALLER_ICO;
  const quiet = Boolean(options.quiet);

  ensureDir(GENERATED_DIR);
  ensureDir(ICONS_DIR);
  ensureDir(SOUNDS_DIR);
  ensureDir(FALLBACK_DIR);

  const report = {
    usedCustomSidebar: false,
    usedCustomInstallerIcon: false,
    sidebarSource: null,
    sidebarBmpPath: path.join(GENERATED_DIR, 'sidebar.bmp'),
    sidebarPngPath: path.join(GENERATED_DIR, 'sidebar.png'),
    installerIconPath: TARGET_INSTALLER_ICO,
    icons: [],
    sounds: [],
    macDmgAssets: null,
  };

  const targetBmpW = 356;
  const targetBmpH = 534;

  if (fs.existsSync(sourceSidebarPath)) {
    const pngBuf = fs.readFileSync(sourceSidebarPath);
    const decoded = decodePng(pngBuf);
    const covered = resizeCoverRgba(decoded, targetBmpW, targetBmpH);
    fs.writeFileSync(report.sidebarBmpPath, encodeBmp24(covered.width, covered.height, covered.rgba));
    fs.writeFileSync(report.sidebarPngPath, pngBuf);
    report.usedCustomSidebar = true;
    report.sidebarSource = sourceSidebarPath;
    if (!quiet) {
      console.log(`[SecretArea Installer] Prepared custom sidebar artwork (${decoded.width}x${decoded.height}) -> ${path.relative(REPO_ROOT, report.sidebarBmpPath)}`);
    }
  } else {
    const fb = buildFallbackSidebar(targetBmpW, targetBmpH);
    const fbPng = encodePngRgba(fb.width, fb.height, fb.rgba);
    const fbBmp = encodeBmp24(fb.width, fb.height, fb.rgba);
    fs.writeFileSync(path.join(FALLBACK_DIR, 'sidebar-fallback.png'), fbPng);
    fs.writeFileSync(path.join(FALLBACK_DIR, 'sidebar-fallback.bmp'), fbBmp);
    fs.writeFileSync(report.sidebarPngPath, fbPng);
    fs.writeFileSync(report.sidebarBmpPath, fbBmp);
    report.sidebarSource = path.join(FALLBACK_DIR, 'sidebar-fallback.png');
    if (!quiet) {
      console.warn(`[SecretArea Installer] Custom sidebar PNG not found at ${path.relative(REPO_ROOT, sourceSidebarPath)}; generated branded fallback.`);
    }
  }

  if (!fs.existsSync(path.join(FALLBACK_DIR, 'sidebar-fallback.png')) || !fs.existsSync(path.join(FALLBACK_DIR, 'sidebar-fallback.bmp'))) {
    const fb = buildFallbackSidebar(targetBmpW, targetBmpH);
    fs.writeFileSync(path.join(FALLBACK_DIR, 'sidebar-fallback.png'), encodePngRgba(fb.width, fb.height, fb.rgba));
    fs.writeFileSync(path.join(FALLBACK_DIR, 'sidebar-fallback.bmp'), encodeBmp24(fb.width, fb.height, fb.rgba));
  }

  // Main installer / uninstaller icon
  if (fs.existsSync(sourceIcoPath)) {
    fs.copyFileSync(sourceIcoPath, TARGET_INSTALLER_ICO);
    report.usedCustomInstallerIcon = true;
  } else if (!fs.existsSync(TARGET_INSTALLER_ICO)) {
    fs.writeFileSync(TARGET_INSTALLER_ICO, buildMultiResIcon('welcome'));
  }

  // Generate the UI icons. Progress uses the actual SecretArea installer logo.
  const iconKinds = [
    'welcome',
    'install',
    'progress',
    'completion',
    'launcher',
    'downloads',
    'hardware',
    'performance',
    'updates',
    'settings',
  ];

  for (const kind of iconKinds) {
    const outPath = path.join(ICONS_DIR, `${kind}.ico`);

    if (kind === 'progress' && fs.existsSync(sourceIcoPath)) {
      fs.copyFileSync(sourceIcoPath, outPath);
    } else {
      fs.writeFileSync(outPath, buildMultiResIcon(kind));
    }

    report.icons.push(outPath);
  }

  // Subtle WAV UI sounds + calm looping installer soundtrack
  for (const soundKind of ['step', 'click', 'complete', 'ambient']) {
    const outPath = path.join(SOUNDS_DIR, `${soundKind}.wav`);
    fs.writeFileSync(outPath, generateSoundWav(soundKind));
    report.sounds.push(outPath);
  }

  report.macDmgAssets = prepareMacDmgAssets({ quiet });

  return report;
}

async function beforePack(context) {
  if (context && context.electronPlatformName === 'darwin') {
    prepareMacDmgAssets({ quiet: false });
    return;
  }
  if (context && context.electronPlatformName && context.electronPlatformName !== 'win32') {
    return;
  }
  prepareInstallerAssets({ quiet: false });
}

module.exports = beforePack;
module.exports.beforePack = beforePack;
module.exports.prepareInstallerAssets = prepareInstallerAssets;
module.exports.prepareMacDmgAssets = prepareMacDmgAssets;
module.exports.decodePng = decodePng;

if (require.main === module) {
  prepareInstallerAssets({ quiet: false });
}
