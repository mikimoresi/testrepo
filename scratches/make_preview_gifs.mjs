import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';

const RAW_DIR = '/home/belva/vibing/aikira/assets/raw';
const OUT_DIR = '/home/belva/vibing/aikira/scratches/preview';
await fs.mkdir(OUT_DIR, { recursive: true });

const FONT_5X7 = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
};

function drawLabel4Bit(buf128, text) {
  const upper = text.toUpperCase();
  const barTop = 114;
  for (let x = 0; x < 128; x++) buf128[barTop * 128 + x] = 5;
  for (let y = barTop + 1; y < 128; y++) {
    for (let x = 0; x < 128; x++) buf128[y * 128 + x] = 0;
  }
  const charW = 6;
  const totalW = upper.length * charW - 1;
  let startX = Math.max(2, Math.floor((128 - totalW) / 2));
  const startY = barTop + 4;
  for (const ch of upper) {
    const glyph = FONT_5X7[ch] ?? FONT_5X7[' '];
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if ((bits >> (4 - col)) & 1) {
          const px = startX + col;
          const py = startY + row;
          if (px >= 0 && px < 128 && py >= 0 && py < 128) {
            buf128[py * 128 + px] = 15;
          }
        }
      }
    }
    startX += charW;
  }
}

/**
 * Rock-steady procedural speech bubble on 128x128 4-bit OLED canvas
 * with a gentle 4-bit grayscale wave across 3 dots (period = 8 frames).
 */
function drawSpeechBubble4Bit(buf128, frameIdx) {
  const x0 = 105, x1 = 126; // 22px wide
  const y0 = 4, y1 = 17;    // 14px tall
  const setPx = (x, y, v) => {
    if (x >= 0 && x < 128 && y >= 0 && y < 128) buf128[y * 128 + x] = v;
  };

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const isCorner = (x === x0 || x === x1) && (y === y0 || y === y1);
      if (isCorner) continue;
      const isBorder = x === x0 || x === x1 || y === y0 || y === y1;
      setPx(x, y, isBorder ? 13 : 0);
    }
  }
  setPx(x0 + 1, y0 + 1, 13);
  setPx(x1 - 1, y0 + 1, 13);
  setPx(x0 + 1, y1 - 1, 13);
  setPx(x1 - 1, y1 - 1, 13);

  // Small tail toward dragon's mouth
  setPx(x0 + 3, y1, 0);
  setPx(x0 + 4, y1, 0);
  setPx(x0 + 2, y1 + 1, 13);
  setPx(x0 + 5, y1 + 1, 13);
  setPx(x0 + 1, y1 + 2, 13);
  setPx(x0 + 4, y1 + 2, 13);
  setPx(x0 + 1, y1 + 3, 13);
  setPx(x0 + 2, y1 + 3, 13);
  setPx(x0 + 3, y1 + 3, 13);

  const wave = [3, 5, 8, 12, 15, 12, 8, 5];
  const dotXs = [110, 115, 120];
  const dotY = 10;
  for (let i = 0; i < 3; i++) {
    const level = wave[(frameIdx - 2 * i + 16) % 8];
    const dx = dotXs[i];
    setPx(dx, dotY, level);
    setPx(dx + 1, dotY, level);
    setPx(dx, dotY + 1, level);
    setPx(dx + 1, dotY + 1, level);
  }
}

async function loadCells256(name, { borderInset = 6 } = {}) {
  const inputPath = path.join(RAW_DIR, `${name}.jpg`);
  const { data, info } = await sharp(inputPath)
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const cw = Math.floor(info.width / 4);
  const ch = Math.floor(info.height / 4);
  const cells = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const cell = new Uint8Array(256 * 256);
      for (let y = 0; y < 256; y++) {
        const srcRow = (r * ch + y) * info.width + c * cw;
        cell.set(data.subarray(srcRow, srcRow + 256), y * 256);
      }
      // Kill adjacent-cell border bleed in the outer inset ring (white bg)
      if (borderInset > 0) {
        for (let y = 0; y < 256; y++) {
          for (let x = 0; x < 256; x++) {
            if (x < borderInset || x >= 256 - borderInset || y < borderInset) {
              cell[y * 256 + x] = 255;
            }
          }
        }
      }
      cells.push(cell);
    }
  }
  return cells;
}

function stripAiSpeechBubble256(cell) {
  const out = new Uint8Array(cell);
  const visited = new Uint8Array(256 * 256);
  const queue = new Int32Array(256 * 256);
  let head = 0, tail = 0;

  for (let y = 0; y <= 98; y++) {
    for (let x = 212; x < 256; x++) {
      const idx = y * 256 + x;
      if (!visited[idx] && out[idx] < 245) {
        visited[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }
  while (head < tail) {
    const idx = queue[head++];
    const x = idx & 255;
    const y = idx >> 8;
    out[idx] = 255;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 206 || nx > 255 || ny < 0 || ny > 108) continue;
      const nIdx = ny * 256 + nx;
      if (!visited[nIdx] && out[nIdx] < 245) {
        visited[nIdx] = 1;
        queue[tail++] = nIdx;
      }
    }
  }
  return out;
}

/**
 * Downsample 256x256 -> 128x128 and convert white-bg -> 4-bit OLED (black bg = 0).
 * Removes BOTH outer white background AND enclosed white background holes (outside eye/flame whitelists).
 */
function cell256ToOled4Bit(cell256, { allowFireWhite = false } = {}) {
  const raw128 = new Uint8Array(128 * 128);
  for (let y = 0; y < 128; y++) {
    const sy0 = y * 2;
    for (let x = 0; x < 128; x++) {
      const sx0 = x * 2;
      const sum =
        cell256[sy0 * 256 + sx0] +
        cell256[sy0 * 256 + sx0 + 1] +
        cell256[(sy0 + 1) * 256 + sx0] +
        cell256[(sy0 + 1) * 256 + sx0 + 1];
      raw128[y * 128 + x] = sum >> 2;
    }
  }

  const N = 128 * 128;
  const isBg = new Uint8Array(N);
  const queue = new Int32Array(N);
  let head = 0, tail = 0;
  const BG_THRESH = 226;

  const trySeed = (idx) => {
    if (!isBg[idx] && raw128[idx] >= BG_THRESH) {
      isBg[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < 128; x++) {
    trySeed(x);
    trySeed(127 * 128 + x);
  }
  for (let y = 0; y < 128; y++) {
    trySeed(y * 128);
    trySeed(y * 128 + 127);
  }
  while (head < tail) {
    const idx = queue[head++];
    const x = idx & 127;
    const y = idx >> 7;
    if (x > 0) trySeed(idx - 1);
    if (x < 127) trySeed(idx + 1);
    if (y > 0) trySeed(idx - 128);
    if (y < 127) trySeed(idx + 128);
  }

  // Eliminate enclosed white background holes (e.g. between horns & ears, whiskers & cheek, chin gaps).
  // In non-fire states, the ONLY legitimate bright white (>=218) pixels are the two tiny eye highlights
  // inside the eye region (x in [45..90], y in [52..76] surrounded by dark pupil pixels).
  // In fire states, the flame is a large bright white core (> 25 px connected component in y >= 62).
  const visitedW = new Uint8Array(N);
  for (let y = 1; y < 127; y++) {
    for (let x = 1; x < 127; x++) {
      const idx = y * 128 + x;
      if (isBg[idx] || visitedW[idx] || raw128[idx] < 218) continue;
      // BFS this bright white island
      const comp = [idx];
      visitedW[idx] = 1;
      let minX = x, maxX = x, minY = y, maxY = y;
      for (let h = 0; h < comp.length; h++) {
        const cur = comp[h];
        const cx = cur & 127, cy = cur >> 7;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || nx > 127 || ny < 0 || ny > 127) continue;
          const nIdx = ny * 128 + nx;
          if (!isBg[nIdx] && !visitedW[nIdx] && raw128[nIdx] >= 218) {
            visitedW[nIdx] = 1;
            comp.push(nIdx);
          }
        }
      }
      const inEyeZone = minX >= 45 && maxX <= 90 && minY >= 52 && maxY <= 76 && comp.length <= 12;
      const isFlameCore = allowFireWhite && maxY >= 64 && comp.length >= 16;
      if (!inEyeZone && !isFlameCore) {
        // Enclosed background pocket -> turn pure OLED black!
        for (const pIdx of comp) isBg[pIdx] = 1;
      }
    }
  }

  // Clean 1px white-black anti-aliasing fringe adjacent to background (8-neighbor aware)
  const bgCopy = new Uint8Array(isBg);
  for (let y = 1; y < 127; y++) {
    for (let x = 1; x < 127; x++) {
      const idx = y * 128 + x;
      if (bgCopy[idx]) continue;
      let bgN = 0, darkN = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nIdx = (y + dy) * 128 + (x + dx);
          if (bgCopy[nIdx]) bgN++;
          if (raw128[nIdx] < 50) darkN++;
        }
      }
      if (bgN === 0) continue;
      const v = raw128[idx];
      if (v >= 180 || (darkN > 0 && v >= 50)) isBg[idx] = 1;
    }
  }

  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (isBg[i]) {
      out[i] = 0;
      continue;
    }
    const v = raw128[i];
    if (v < 35) {
      out[i] = 1;
    } else {
      out[i] = Math.min(15, Math.max(4, Math.round(4 + ((v - 35) / 220) * 11)));
    }
  }
  return out;
}

function findAlignmentShift128(frame128, ref128, { dxRange = 10, dyRange = 8 } = {}) {
  let bestDx = 0, bestDy = 0, bestScore = Infinity;
  for (let dy = -dyRange; dy <= dyRange; dy++) {
    for (let dx = -dxRange; dx <= dxRange; dx++) {
      let xorErr = 0, l1Err = 0;
      for (let y = 4; y <= 42; y++) {
        const sy = y - dy;
        const rowRef = y * 128;
        const rowSrc = sy * 128;
        for (let x = 15; x <= 101; x++) {
          const sx = x - dx;
          const vSrc = sx >= 0 && sx < 128 && sy >= 0 && sy < 128 ? frame128[rowSrc + sx] : 0;
          const vRef = ref128[rowRef + x];
          xorErr += (vSrc >= 2 ? 1 : 0) ^ (vRef >= 2 ? 1 : 0);
          l1Err += Math.abs(vSrc - vRef);
        }
      }
      const score = xorErr * 10000 + l1Err * 10 + Math.abs(dx) + Math.abs(dy);
      if (score < bestScore) {
        bestScore = score;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  return { dx: bestDx, dy: bestDy };
}

function shiftFrame128(frame128, dx, dy) {
  const out = new Uint8Array(128 * 128);
  for (let y = 0; y < 128; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= 128) continue;
    for (let x = 0; x < 128; x++) {
      const sx = x - dx;
      if (sx < 0 || sx >= 128) continue;
      out[y * 128 + x] = frame128[sy * 128 + sx];
    }
  }
  return out;
}

function computeMedianFrame128(frames) {
  const out = new Uint8Array(128 * 128);
  const vals = new Uint8Array(frames.length);
  const mid = frames.length >> 1;
  for (let i = 0; i < 128 * 128; i++) {
    for (let f = 0; f < frames.length; f++) vals[f] = frames[f][i];
    vals.sort();
    out[i] = vals[mid];
  }
  return out;
}

/**
 * Remove tiny isolated bright speckles (<=2px, L>=13) outside eye highlights / flame / bubble.
 */
function scrubStrayBrightDots(frame128, { allowFlame = false } = {}) {
  const out = new Uint8Array(frame128);
  for (let y = 1; y < 114; y++) {
    for (let x = 1; x < 127; x++) {
      const idx = y * 128 + x;
      if (out[idx] < 13) continue;
      const inEyeHL =
        ((x >= 47 && x <= 57) || (x >= 75 && x <= 86)) && y >= 55 && y <= 75;
      if (inEyeHL) continue;
      if (allowFlame && y >= 58) continue;

      // Replace stray bright dot with median of its 3x3 neighbors
      const neigh = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          neigh.push(frame128[(y + dy) * 128 + (x + dx)]);
        }
      }
      neigh.sort((a, b) => a - b);
      out[idx] = Math.min(out[idx], neigh[4]);
    }
  }
  return out;
}

/**
 * Remove tiny disconnected bleed islands touching the 2px outer frame ring (except flame).
 */
function scrubBorderBleed(frame128, { allowFlameEdges = false } = {}) {
  const out = new Uint8Array(frame128);
  const visited = new Uint8Array(128 * 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const onRing = x <= 2 || x >= 125 || y <= 2;
      if (!onRing) continue;
      if (allowFlameEdges && y >= 56 && (x <= 2 || x >= 125)) continue;
      const idx = y * 128 + x;
      if (visited[idx] || out[idx] === 0) continue;
      const comp = [idx];
      visited[idx] = 1;
      for (let h = 0; h < comp.length; h++) {
        const cur = comp[h];
        const cx = cur & 127, cy = cur >> 7;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || nx > 127 || ny < 0 || ny > 127) continue;
            const nIdx = ny * 128 + nx;
            if (!visited[nIdx] && out[nIdx] > 0) {
              visited[nIdx] = 1;
              comp.push(nIdx);
            }
          }
        }
      }
      if (comp.length <= 20) {
        for (const p of comp) out[p] = 0;
      }
    }
  }
  return out;
}

/**
 * Composite an internal animated face rectangle (Rule A) smoothly onto `master`:
 * keeps the head contour & neck 100% locked to `master`, smoothly feathers the rect border (2px).
 */
function compositeRectRuleA(dest, src, master, rect, { diffThresh = 2 } = {}) {
  const { x0, x1, y0, y1 } = rect;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const idx = y * 128 + x;
      const m = master[idx];
      const s = src[idx];
      // Do not spill outside the dragon's face/neck silhouette
      if (m === 0 && s < 2) continue;
      if (Math.abs(s - m) < diffThresh) continue;
      const d = Math.min(x - x0, x1 - x, y - y0, y1 - y);
      const alpha = Math.min(1, (d + 1) / 3);
      dest[idx] = Math.round(alpha * s + (1 - alpha) * m);
    }
  }
}

/**
 * Composite an external overlay rectangle (Rule B, e.g. Zzz or smoke) ONLY where `master === 0` (pure background).
 */
function compositeOverlayRuleB(dest, src, master, rect, { minLevel = 2 } = {}) {
  const { x0, x1, y0, y1 } = rect;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const idx = y * 128 + x;
      if (master[idx] === 0 && src[idx] >= minLevel) {
        dest[idx] = src[idx];
      }
    }
  }
}

function upscaleNearest(buf128, scale) {
  const size = 128 * scale;
  const out = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    const sy = Math.floor(y / scale) * 128;
    const dy = y * size;
    for (let x = 0; x < size; x++) {
      out[dy + x] = buf128[sy + Math.floor(x / scale)];
    }
  }
  return out;
}

function encodeGif89a(frames, width, height, delaysMs, contrast = 1.0) {
  const chunks = [];
  const pushBytes = (...bytes) => chunks.push(Buffer.from(bytes));
  chunks.push(Buffer.from('GIF89a', 'ascii'));

  const lsd = Buffer.alloc(7);
  lsd.writeUInt16LE(width, 0);
  lsd.writeUInt16LE(height, 2);
  lsd[4] = 0xb3;
  chunks.push(lsd);

  const gct = Buffer.alloc(16 * 3);
  for (let i = 0; i < 16; i++) {
    const v = Math.min(255, Math.max(0, Math.round(i * 17 * contrast)));
    gct[i * 3] = v;
    gct[i * 3 + 1] = v;
    gct[i * 3 + 2] = v;
  }
  chunks.push(gct);

  chunks.push(
    Buffer.from([
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
    ]),
  );

  for (let f = 0; f < frames.length; f++) {
    const pixels = frames[f];
    const delayCs = Math.max(2, Math.round((delaysMs[f] ?? 120) / 10));

    const gce = Buffer.alloc(8);
    gce[0] = 0x21; gce[1] = 0xf9; gce[2] = 0x04; gce[3] = 0x04;
    gce.writeUInt16LE(delayCs, 4);
    chunks.push(gce);

    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(width, 5);
    desc.writeUInt16LE(height, 7);
    chunks.push(desc);

    const minCodeSize = 4, clearCode = 16, eoiCode = 17;
    pushBytes(minCodeSize);
    const encodedBytes = [];
    let bitBuf = 0, bitCount = 0;
    const emitCode = (code, bits) => {
      bitBuf |= code << bitCount;
      bitCount += bits;
      while (bitCount >= 8) {
        encodedBytes.push(bitBuf & 0xff);
        bitBuf >>= 8;
        bitCount -= 8;
      }
    };

    let codeSize = minCodeSize + 1, nextCode = eoiCode + 1;
    let dict = new Map();
    emitCode(clearCode, codeSize);
    let prefix = pixels[0];

    for (let i = 1; i < pixels.length; i++) {
      const k = pixels[i];
      const key = (prefix << 8) | k;
      const hit = dict.get(key);
      if (hit !== undefined) {
        prefix = hit;
      } else {
        emitCode(prefix, codeSize);
        if (nextCode < 4096) {
          dict.set(key, nextCode);
          if (nextCode === 1 << codeSize && codeSize < 12) codeSize++;
          nextCode++;
        } else {
          emitCode(clearCode, codeSize);
          dict = new Map();
          codeSize = minCodeSize + 1;
          nextCode = eoiCode + 1;
        }
        prefix = k;
      }
    }
    emitCode(prefix, codeSize);
    emitCode(eoiCode, codeSize);
    if (bitCount > 0) encodedBytes.push(bitBuf & 0xff);

    for (let offset = 0; offset < encodedBytes.length; offset += 255) {
      const len = Math.min(255, encodedBytes.length - offset);
      chunks.push(Buffer.from([len, ...encodedBytes.slice(offset, offset + len)]));
    }
    pushBytes(0x00);
  }
  pushBytes(0x3b);
  return Buffer.concat(chunks);
}

// =========================================================================
// STAGE 1: Load & align all 4 sprite sheets to a single canonical anchor
// =========================================================================
const awakeCells = await loadCells256('awake_idle', { borderInset: 6 });
const talkingCells = (await loadCells256('talking', { borderInset: 6 })).map(stripAiSpeechBubble256);
const sleepCells = await loadCells256('sleep_anim', { borderInset: 6 });
// Keep left/right edges intact for fire_breath flames (inset=0); scrub tiny non-flame bleed later
const fireCells = await loadCells256('fire_breath', { borderInset: 0 });

const canonicalAnchor128 = shiftFrame128(cell256ToOled4Bit(awakeCells[0]), -2, 2);

function alignSheet(cells, { allowFireWhite = false, clampFire = false } = {}) {
  return cells.map((cell, f) => {
    const rawOled = cell256ToOled4Bit(cell, { allowFireWhite });
    let { dx, dy } = findAlignmentShift128(rawOled, canonicalAnchor128, { dxRange: 10, dyRange: 8 });
    if (clampFire && (f === 7 || f === 8)) {
      let minX = 127;
      for (let y = 0; y < 114; y++) {
        for (let x = 0; x < 128; x++) {
          if (rawOled[y * 128 + x] >= 2 && x < minX) minX = x;
        }
      }
      dx = Math.max(-minX, Math.min(dx, 0));
    }
    return scrubBorderBleed(shiftFrame128(rawOled, dx, dy), { allowFlameEdges: allowFireWhite });
  });
}

const alignedAwake = alignSheet(awakeCells);
const alignedTalking = alignSheet(talkingCells);
const alignedSleep = alignSheet(sleepCells);
const alignedFire = alignSheet(fireCells, { allowFireWhite: true, clampFire: true });

// =========================================================================
// STAGE 2: Build rock-solid Master Base Sprite (median across calm frames)
// =========================================================================
// Use awake + talking + sleep (48 frames) for rock-solid horns/ears/head/neck,
// then copy continuous crisp curly whiskers from canonical frame `alignedAwake[0]`
// (a 48-frame median breaks thin 2px whisker curves that shift slightly across raw frames).
const masterCalmRaw = computeMedianFrame128([...alignedAwake, ...alignedTalking, ...alignedSleep]);
const whiskerZones = [
  { x0: 4, x1: 44, y0: 82, y1: 118 },   // left curly whisker
  { x0: 84, x1: 124, y0: 82, y1: 118 }, // right curly whisker
];
for (const z of whiskerZones) {
  for (let y = z.y0; y <= z.y1; y++) {
    for (let x = z.x0; x <= z.x1; x++) {
      const idx = y * 128 + x;
      // Preserve solid neck/cheek structure from median, take outer curly whisker cleanly from f0
      if (x <= 40 || x >= 88) {
        masterCalmRaw[idx] = alignedAwake[0][idx];
      }
    }
  }
}
const masterCalm = scrubStrayBrightDots(masterCalmRaw);
// Build clean closed-eyes patch for sleep_anim (median of sleep's 16 frames inside eyes zone)
const masterSleep = scrubStrayBrightDots(computeMedianFrame128(alignedSleep));

// Animated face zones (verified against aligned dragon coordinates)
const RECT_EYES = { x0: 42, x1: 89, y0: 52, y1: 77 };
const RECT_MOUTH = { x0: 45, x1: 85, y0: 77, y1: 108 };
const RECT_ZZZ = { x0: 96, x1: 126, y0: 4, y1: 80 };
const RECT_SMOKE = { x0: 96, x1: 126, y0: 14, y1: 84 };

// --- Build AWAKE_IDLE (100% locked silhouette + crisp eyes/smile) ---
const finalAwake = alignedAwake.map((src) => {
  const frame = new Uint8Array(masterCalm);
  compositeRectRuleA(frame, src, masterCalm, RECT_EYES, { diffThresh: 2 });
  compositeRectRuleA(frame, src, masterCalm, RECT_MOUTH, { diffThresh: 2 });
  return scrubStrayBrightDots(frame);
});

// --- Build TALKING (100% locked silhouette + animated eyes/mouth + rock-steady wave bubble) ---
const finalTalking = alignedTalking.map((src, f) => {
  const frame = new Uint8Array(masterCalm);
  compositeRectRuleA(frame, src, masterCalm, RECT_EYES, { diffThresh: 2 });
  compositeRectRuleA(frame, src, masterCalm, RECT_MOUTH, { diffThresh: 2 });
  const cleaned = scrubStrayBrightDots(frame);
  drawSpeechBubble4Bit(cleaned, f);
  return cleaned;
});

// --- Build SLEEP_ANIM (100% locked sleeping dragon + smooth Zzz overlay only on pure black bg) ---
const sleepBase = new Uint8Array(masterCalm);
compositeRectRuleA(sleepBase, masterSleep, masterCalm, RECT_EYES, { diffThresh: 1 });
compositeRectRuleA(sleepBase, masterSleep, masterCalm, RECT_MOUTH, { diffThresh: 1 });
const cleanSleepBase = scrubStrayBrightDots(sleepBase);

const finalSleep = alignedSleep.map((src) => {
  const frame = new Uint8Array(cleanSleepBase);
  // Only paint floating Zzz in pure background to the right of the horns
  compositeOverlayRuleB(frame, src, cleanSleepBase, RECT_ZZZ, { minLevel: 2 });
  return scrubStrayBrightDots(frame);
});

// --- Build FIRE_BREATH ---
// Calm / charge / proud-smile frames (0,1,11..15): 100% locked to masterCalm + eyes/mouth/smoke!
// Forward/right/down flame frames (2,3,4,5,10): lock upper horns (y<=44) to masterCalm so horns never wobble!
// Left head-turn flame frames (6,7,8,9): preserve authentic head turn + full left flame, scrub bleed & stray dots!
const CALM_FIRE_FRAMES = new Set([0, 1, 11, 12, 13, 14, 15]);
const SMOKE_FIRE_FRAMES = new Set([11, 12, 13]);
const LOCK_HORNS_FIRE_FRAMES = new Set([2, 3, 4, 5, 10]);

const finalFire = alignedFire.map((src, f) => {
  let frame;
  if (CALM_FIRE_FRAMES.has(f)) {
    frame = new Uint8Array(masterCalm);
    compositeRectRuleA(frame, src, masterCalm, { x0: 40, x1: 91, y0: 50, y1: 77 }, { diffThresh: 2 });
    compositeRectRuleA(frame, src, masterCalm, RECT_MOUTH, { diffThresh: 2 });
    if (SMOKE_FIRE_FRAMES.has(f)) {
      compositeOverlayRuleB(frame, src, masterCalm, RECT_SMOKE, { minLevel: 2 });
    }
    frame = scrubStrayBrightDots(frame);
  } else if (LOCK_HORNS_FIRE_FRAMES.has(f)) {
    frame = scrubStrayBrightDots(src, { allowFlame: true });
    // Lock rigid antler horns above forehead (y <= 44) to masterCalm so zero horn wobble
    for (let y = 0; y <= 44; y++) {
      for (let x = 15; x <= 102; x++) {
        frame[y * 128 + x] = masterCalm[y * 128 + x];
      }
    }
  } else {
    frame = scrubStrayBrightDots(src, { allowFlame: true });
  }
  drawLabel4Bit(frame, 'DEPLOY BREVAGURU');
  return frame;
});

// =========================================================================
// STAGE 3: Strict numeric verifyBake() + GIF export
// =========================================================================
function verifyBake(name, frames, { allowFlame = false, hasBubble = false, hasBanner = false } = {}) {
  const maxYCheck = hasBanner ? 113 : 127;
  // 1. Horns edge blinking (cyclic f15 -> f00) on non-turn frames
  let hornsEdgeBlinking = 0;
  let neckEdgeBlinking = 0;
  const checkIndices = name === 'fire_breath' ? [0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15] : [...Array(16).keys()];
  for (let i = 0; i < checkIndices.length; i++) {
    const a = frames[checkIndices[i]];
    const b = frames[checkIndices[(i + 1) % checkIndices.length]];
    for (let y = 4; y <= 44; y++) {
      // Exclude x >= 96 where floating Zzz / rising smoke intentionally animate outside the right horn
      for (let x = 15; x <= 95; x++) {
        if ((a[y * 128 + x] >= 4) !== (b[y * 128 + x] >= 4)) hornsEdgeBlinking++;
      }
    }
    if (name !== 'fire_breath') {
      for (let y = 109; y <= 127; y++) {
        for (let x = 35; x <= 92; x++) {
          if ((a[y * 128 + x] >= 4) !== (b[y * 128 + x] >= 4)) neckEdgeBlinking++;
        }
      }
    }
  }

  // 2. Stray bright dots (>=13) outside eye highlights / light belly stripes / flame / bubble / banner
  let strayBrightDots = 0;
  for (const fr of frames) {
    for (let y = 0; y <= maxYCheck; y++) {
      for (let x = 0; x < 128; x++) {
        if (fr[y * 128 + x] < 13) continue;
        if (hasBubble && x >= 104 && y <= 21) continue;
        if (((x >= 47 && x <= 57) || (x >= 75 && x <= 86)) && y >= 55 && y <= 75) continue;
        if (x >= 44 && x <= 84 && y >= 102) continue; // legitimate light-gray neck/belly scales
        if (allowFlame && y >= 58) continue;
        strayBrightDots++;
      }
    }
  }

  // 3. Anti-freeze check: count frames differing from frame 0 in active zone
  let activeDiffFrames = 0;
  for (let f = 1; f < frames.length; f++) {
    let diff = 0;
    for (let i = 0; i < 128 * (maxYCheck + 1); i++) {
      if (Math.abs(frames[f][i] - frames[0][i]) >= 3) diff++;
    }
    if (diff >= 10) activeDiffFrames++;
  }

  return { hornsEdgeBlinking, neckEdgeBlinking, strayBrightDots, activeDiffFrames };
}

const OUTPUTS = [
  {
    name: 'fire_breath',
    frames: finalFire,
    contrast: 1.0,
    delaysMs: [280, 240, 110, 110, 130, 110, 110, 110, 130, 120, 130, 260, 260, 260, 220, 300],
    opts: { allowFlame: true, hasBanner: true },
  },
  {
    name: 'awake_idle',
    frames: finalAwake,
    contrast: 1.0,
    delaysMs: [550, 180, 180, 180, 220, 90, 100, 200, 450, 180, 180, 200, 380, 260, 200, 420],
    opts: {},
  },
  {
    name: 'talking',
    frames: finalTalking,
    contrast: 1.0,
    delaysMs: new Array(16).fill(170),
    opts: { hasBubble: true },
  },
  {
    name: 'sleep_anim',
    frames: finalSleep,
    contrast: 0.55,
    delaysMs: [500, 280, 280, 240, 240, 240, 240, 240, 320, 240, 240, 240, 240, 280, 280, 500],
    opts: {},
  },
];

for (const item of OUTPUTS) {
  const report = verifyBake(item.name, item.frames, item.opts);
  const upscaled = item.frames.map((fr) => upscaleNearest(fr, 3));
  const gifBuf = encodeGif89a(upscaled, 384, 384, item.delaysMs, item.contrast);
  const outGif = path.join(OUT_DIR, `${item.name}_v3_oled.gif`);
  await fs.writeFile(outGif, gifBuf);

  // Save a 2x2 visual contact sheet (frames 0, 3, 7, 12) for instant visual inspection
  const sheet = Buffer.alloc(768 * 768);
  const picks = [0, 3, 7, 12];
  for (let p = 0; p < 4; p++) {
    const fr = upscaled[picks[p]];
    const ox = (p % 2) * 384;
    const oy = Math.floor(p / 2) * 384;
    for (let y = 0; y < 384; y++) {
      for (let x = 0; x < 384; x++) {
        sheet[(oy + y) * 768 + (ox + x)] = Math.min(255, Math.round(fr[y * 384 + x] * 17 * item.contrast));
      }
    }
  }
  await sharp(sheet, { raw: { width: 768, height: 768, channels: 1 } })
    .png()
    .toFile(path.join(OUT_DIR, `${item.name}_v3_check.png`));

  console.log(`[${item.name}] ${(gifBuf.length / 1024).toFixed(1)}KB | verify=`, JSON.stringify(report));
}
