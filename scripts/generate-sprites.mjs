#!/usr/bin/env node
/**
 * Deterministic 32x32 Chibi Shenron pixel-art sprite generator for Aikira.
 *
 * Produces:
 *   - assets/raw/reference_4x4.png   (16-frame turnaround -90° <-> 0° <-> +90°, 1024x1024 lossless 1-ch PNG)
 *   - assets/raw/awake_idle.png      (16-frame calm idle + blink + happy squint)
 *   - assets/raw/talking.png         (16-frame lip-sync + native 32x32 3-dot wave speech bubble)
 *   - assets/raw/fire_breath.png     (16-frame turnaround fire breath + proud smile & smoke)
 *   - assets/raw/sleep_anim.png      (16-frame peaceful sleep + drifting Zzz)
 *   - scratches/preview/*_oled.gif   (384x384 4-bit animated OLED previews)
 *   - scratches/preview/all_sprites_contact_sheet.png
 *
 * Design specification & locked rules:
 *   .agents/doc_driven_dev/procedures/sprite-generation.md
 */

import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS_RAW = path.join(ROOT, 'assets', 'raw');
const PREVIEW_DIR = path.join(ROOT, 'scratches', 'preview');
const REF_PROPOSALS_DIR = path.join(ROOT, 'scratches', 'ref_proposals');

// Exact locked 6-level SSD1327 4-bit grayscale palette (.kdmlhw -> nibbles 0x0, 0x0, 0x4, 0x8, 0xB, 0xD, 0xF)
export const OLED_PAL = [
  [0, 0, 0],       // 0 '.' pure black OLED background (burn-in safe)
  [0, 0, 0],       // 1 'k' internal ink: eyes, nostrils, mouth
  [68, 68, 68],    // 2 'd' dark shadow, nose/nostril creases, faint smoke
  [136, 136, 136], // 3 'm' mid dragon scales, outer flame lick
  [187, 187, 187], // 4 'l' bright highlight, snout bridge, cheek tufts
  [221, 221, 221], // 5 'h' horns, jaw, belly bands, whiskers, inner flame
  [255, 255, 255], // 6 'w' eye sparkle, fangs, horn/whisker tips, flame core
];

export const COLOR_PAL = [
  [16, 18, 24],
  [16, 16, 20],
  [16, 98, 34],
  [44, 170, 40],
  [140, 224, 48],
  [248, 218, 56],
  [255, 255, 255],
];

// Color companion palette variant for fire_breath (warm fiery tones on flame pixels optional; standard palette used for reference)
export class Grid32 {
  constructor() {
    this.size = 32;
    this.data = new Uint8Array(32 * 32);
  }
  clone() {
    const out = new Grid32();
    out.data.set(this.data);
    return out;
  }
  ok(x, y) { return x >= 0 && x < 32 && y >= 0 && y < 32; }
  get(x, y) {
    x = Math.round(x); y = Math.round(y);
    return this.ok(x, y) ? this.data[y * 32 + x] : 0;
  }
  set(x, y, c) {
    x = Math.round(x); y = Math.round(y);
    if (this.ok(x, y)) this.data[y * 32 + x] = c;
  }
  setSym(x, y, c) {
    this.set(x, y, c);
    this.set(31 - Math.round(x), y, c);
  }
  rect(x0, y0, x1, y1, c) {
    const ax = Math.min(Math.round(x0), Math.round(x1));
    const bx = Math.max(Math.round(x0), Math.round(x1));
    const ay = Math.min(Math.round(y0), Math.round(y1));
    const by = Math.max(Math.round(y0), Math.round(y1));
    for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) this.set(x, y, c);
  }
  hline(x0, x1, y, c) {
    const a = Math.min(Math.round(x0), Math.round(x1));
    const b = Math.max(Math.round(x0), Math.round(x1));
    for (let x = a; x <= b; x++) this.set(x, y, c);
  }
  vline(x, y0, y1, c) {
    const a = Math.min(Math.round(y0), Math.round(y1));
    const b = Math.max(Math.round(y0), Math.round(y1));
    for (let y = a; y <= b; y++) this.set(x, y, c);
  }
  line(x0, y0, x1, y1, c) {
    x0 = Math.round(x0); y0 = Math.round(y0);
    x1 = Math.round(x1); y1 = Math.round(y1);
    let dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    let dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    while (true) {
      this.set(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  lineSym(x0, y0, x1, y1, c) {
    this.line(x0, y0, x1, y1, c);
    this.line(31 - Math.round(x0), y0, 31 - Math.round(x1), y1, c);
  }
  ellipse(cx, cy, rx, ry, c) {
    for (let y = Math.floor(cy - ry - 1); y <= Math.ceil(cy + ry + 1); y++) {
      for (let x = Math.floor(cx - rx - 1); x <= Math.ceil(cx + rx + 1); x++) {
        if (!this.ok(x, y)) continue;
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1.0) this.set(x, y, c);
      }
    }
  }
  poly(pts, c) {
    let minY = Infinity, maxY = -Infinity;
    for (const [, y] of pts) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
    for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
      const xs = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= y + 0.5 && y2 > y + 0.5) || (y2 <= y + 0.5 && y1 > y + 0.5)) {
          xs.push(x1 + ((y + 0.5 - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        for (let x = Math.ceil(xs[i] - 0.5); x <= Math.floor(xs[i + 1] - 0.5); x++) {
          if (this.ok(x, y)) this.set(x, y, c);
        }
      }
    }
  }
  polySym(pts, c) {
    this.poly(pts, c);
    this.poly(pts.map(([x, y]) => [31 - x, y]), c);
  }
  mirrorH({ keepTopLeftEyeGlint = true } = {}) {
    const out = new Grid32();
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) out.set(31 - x, y, this.get(x, y));
    }
    if (keepTopLeftEyeGlint) {
      for (let y = 8; y <= 14; y++) {
        for (let x = 6; x <= 24; x++) {
          if (
            out.get(x, y) === 1 &&
            out.get(x + 1, y) === 6 &&
            out.get(x, y + 1) === 1 &&
            out.get(x + 1, y + 1) === 1
          ) {
            out.set(x, y, 6);
            out.set(x + 1, y, 1);
          }
        }
      }
    }
    return out;
  }
  scrubDust() {
    const copy = new Uint8Array(this.data);
    for (let y = 1; y < 31; y++) {
      for (let x = 1; x < 31; x++) {
        if (copy[y * 32 + x] === 0) continue;
        let nb = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if ((dx || dy) && copy[(y + dy) * 32 + (x + dx)] > 0) nb++;
          }
        }
        if (nb === 0) this.data[y * 32 + x] = 0;
      }
    }
  }
  clearBelow(yMax) {
    for (let y = yMax; y < 32; y++) for (let x = 0; x < 32; x++) this.set(x, y, 0);
  }
  static fromAscii(rows, name = 'sprite') {
    const MAP = { '.': 0, k: 1, d: 2, m: 3, l: 4, h: 5, w: 6 };
    if (rows.length !== 32) throw new Error(`${name}: expected 32 rows, got ${rows.length}`);
    const g = new Grid32();
    for (let y = 0; y < 32; y++) {
      const line = rows[y];
      if (line.length !== 32) throw new Error(`${name} row ${y}: expected 32 cols, got ${line.length}`);
      if (y >= 28 && line !== '................................') {
        throw new Error(`${name} row ${y}: banner safety zone y=28..31 must be empty`);
      }
      for (let x = 0; x < 32; x++) {
        const c = MAP[line[x]];
        if (c === undefined) throw new Error(`${name} (${x},${y}): invalid char '${line[x]}'`);
        g.set(x, y, c);
      }
    }
    return g;
  }
}

// =========================================================================
// 1. LOCKED CANONICAL TURNAROUND POSES (-90°, -68°, -45°, -22°, 0° + mirrors)
// =========================================================================

export function buildYaw0_Front08() {
  const f = new Grid32();
  const mid = 15.5;
  const yHornTop = 1, yCrown = 6, yBrow = 9, yEye = 10, ySnoutTop = 13;
  const yNostril = 17, yMouth = 20, yJawBot = 22, yNeckEnd = 27;
  const headHW = 6.4, snoutHW = 3.6, neckHW = 3.4;
  const eyeOffsetX = 3.4, nostrilOffsetX = 1.8, hornBaseX = 3.4;

  for (let y = yJawBot + 1; y <= yNeckEnd; y++) {
    const taper = y === yNeckEnd ? 1 : 0;
    const w = neckHW - taper;
    f.hline(mid - w, mid + w, y, 3);
    f.setSym(Math.round(mid - w), y, 2);
    const bellyW = Math.max(1, w - 1);
    const r = y - (yJawBot + 1);
    f.hline(mid - bellyW, mid + bellyW, y, r % 2 === 0 ? 5 : 4);
  }
  f.hline(mid - neckHW + 1, mid + neckHW - 1, yJawBot + 1, 2);

  const earY = yCrown + 2;
  const tipX = mid - headHW - 3;
  const tipY = earY - 2;
  f.polySym([[mid - headHW + 2, earY], [tipX, tipY], [tipX + 1, earY + 2], [mid - headHW + 2, earY + 3]], 3);
  f.lineSym(mid - headHW + 1, earY, tipX + 1, tipY + 1, 4);
  f.lineSym(mid - headHW + 1, earY + 2, tipX + 1, earY + 1, 2);

  const baseX = mid - headHW + 2;
  const spikes = [[0, 3, -1, 2], [3, 3, 1, 2]];
  for (let i = 0; i < spikes.length; i++) {
    const [dy, len, tipDy, h] = spikes[i];
    const sy = yEye + dy;
    const sx = mid - headHW - len;
    f.polySym([[baseX, sy], [sx, sy + tipDy], [baseX, sy + h]], i === 1 ? 2 : 3);
    f.lineSym(baseX - 1, sy, sx + 1, sy + tipDy, i === 0 ? 4 : 3);
    f.lineSym(baseX - 1, sy + h, sx + 1, sy + tipDy + 1, 2);
  }

  f.ellipse(mid, (yCrown + ySnoutTop) / 2 + 1, headHW, (ySnoutTop - yCrown) / 2 + 1.5, 3);
  f.poly([
    [mid - headHW, yEye], [mid + headHW, yEye],
    [mid + headHW - 1, ySnoutTop + 2], [mid + snoutHW + 0.8, yNostril],
    [mid + snoutHW + 1, yMouth], [mid + snoutHW, yJawBot],
    [mid - snoutHW, yJawBot], [mid - snoutHW - 1, yMouth],
    [mid - snoutHW - 0.8, yNostril], [mid - headHW + 1, ySnoutTop + 2],
  ], 3);
  f.lineSym(mid - headHW + 1, yEye + 2, mid - snoutHW - 1, yNostril, 2);
  f.lineSym(mid - snoutHW - 1, yNostril, mid - snoutHW - 1, yMouth, 2);
  f.lineSym(mid - snoutHW - 1, yMouth, mid - snoutHW, yJawBot, 2);

  f.ellipse(mid, yCrown + 2, Math.max(2, headHW - 2.3), 1.8, 4);
  f.setSym(15, yCrown + 1, 5);

  const bridgeHW = Math.max(1.2, snoutHW - 1.1);
  f.poly([
    [mid - bridgeHW + 0.5, ySnoutTop], [mid + bridgeHW - 0.5, ySnoutTop],
    [mid + bridgeHW + 0.3, yNostril], [mid + bridgeHW, yMouth - 1],
    [mid - bridgeHW, yMouth - 1], [mid - bridgeHW - 0.3, yNostril],
  ], 4);
  f.lineSym(mid - bridgeHW - 1, ySnoutTop + 1, mid - bridgeHW - 1, yNostril - 1, 2);
  f.setSym(Math.round(mid - bridgeHW), ySnoutTop, 3);
  f.setSym(Math.round(mid - bridgeHW), ySnoutTop + 1, 3);
  f.hline(14, 17, yNostril - 1, 4);
  f.hline(15, 16, ySnoutTop + 2, 4);

  const eyeCxL = Math.round(mid - eyeOffsetX);
  const eyeCxR = 31 - eyeCxL;
  f.lineSym(eyeCxL - 1, yBrow, eyeCxL + 1, yBrow, 4);
  f.rect(eyeCxL - 1, yEye, eyeCxL, yEye + 2, 1);
  f.rect(eyeCxR, yEye, eyeCxR + 1, yEye + 2, 1);
  f.set(eyeCxL - 1, yEye, 6);
  f.set(eyeCxR, yEye, 6);

  const nosX = Math.round(mid - nostrilOffsetX);
  f.setSym(nosX, yNostril, 1);
  f.setSym(nosX - 1, yNostril - 1, 2);
  f.setSym(nosX, yNostril - 1, 4);
  f.hline(15, 16, yNostril, 4);

  f.rect(mid - snoutHW + 1, yMouth + 1, mid + snoutHW - 1, yJawBot - 1, 5);
  f.hline(mid - snoutHW + 2, mid + snoutHW - 2, yJawBot, 5);
  f.setSym(Math.round(mid - snoutHW + 1), yJawBot, 4);
  f.setSym(Math.round(mid - snoutHW), yJawBot, 2);
  f.hline(mid - snoutHW + 1, mid + snoutHW - 1, yMouth, 1);
  f.setSym(Math.round(mid - snoutHW), yMouth - 1, 1);
  f.setSym(Math.round(mid - snoutHW + 1), yMouth + 1, 6);

  const hBaseX = Math.round(mid - hornBaseX);
  f.lineSym(hBaseX, yCrown, hBaseX - 4, yCrown - 3, 5);
  f.lineSym(hBaseX - 4, yCrown - 3, hBaseX - 4, yHornTop, 5);
  f.lineSym(hBaseX - 1, yCrown, hBaseX - 5, yCrown - 3, 4);
  f.lineSym(hBaseX - 3, yCrown - 3, hBaseX - 1, yHornTop + 1, 5);
  f.setSym(hBaseX - 4, yHornTop, 6);
  f.setSym(hBaseX, yCrown + 1, 2);

  const wX = Math.round(mid - snoutHW);
  const wY = yNostril + 1;
  const pts = [
    [wX - 1, wY], [wX - 2, wY + 1], [wX - 3, wY + 2], [wX - 4, wY + 2],
    [wX - 5, wY + 2], [wX - 6, wY + 1], [wX - 7, wY], [wX - 7, wY - 1],
  ];
  pts.forEach(([px, py], i) => f.setSym(px, py, i >= pts.length - 2 ? 6 : 5));

  f.scrubDust();
  f.clearBelow(yNeckEnd + 1);
  return f;
}

export function buildYaw90L_SideLocked() {
  const s = new Grid32();
  const yHornTop = 2, yCrown = 7, yBrow = 10, yEye = 11, ySnoutTop = 14, yNostril = 16, yMouth = 19, yJawBot = 21, yNeckEnd = 27;
  const skullCx = 17, skullRx = 5.6, snoutTipX = 7, eyeX = 13, neckW = 5;

  for (let y = yJawBot - 2; y <= yNeckEnd; y++) {
    const t = (y - (yJawBot - 2)) / Math.max(1, yNeckEnd - (yJawBot - 2));
    const curveX = Math.round(skullCx + Math.sin(t * Math.PI * 1.15) * 1.6);
    const xLeft = curveX - Math.floor(neckW / 2);
    const xRight = curveX + Math.ceil(neckW / 2);
    s.hline(xLeft, xRight, y, 3);
    const r = y - (yJawBot - 2);
    s.hline(xLeft, xLeft + 1, y, r % 2 === 0 ? 5 : 4);
    s.set(xRight, y, 2);
    if (y >= yJawBot + 1 && y <= yNeckEnd - 1 && (y - yJawBot) % 2 === 1) s.set(xRight + 1, y, 5);
  }

  const baseX = skullCx + skullRx - 2;
  const earY = yCrown + 1;
  s.poly([[baseX, earY + 1], [baseX + 6, earY - 1], [baseX + 5, earY + 2], [baseX, earY + 4]], 3);
  s.line(baseX + 1, earY + 1, baseX + 5, earY, 4);
  s.line(baseX + 1, earY + 3, baseX + 4, earY + 2, 2);

  const tufts = [[0, 7, -1, 3], [3, 7, 1, 3]];
  for (let i = 0; i < tufts.length; i++) {
    const [sdy, len, tipDy, h] = tufts[i];
    const sy = yEye + sdy;
    s.poly([[baseX, sy], [baseX + len, sy + tipDy], [baseX, sy + h]], i === 1 ? 2 : 3);
    s.line(baseX + 1, sy, baseX + len - 1, sy + tipDy, i === 0 ? 4 : 3);
    s.line(baseX + 1, sy + h, baseX + len - 1, sy + tipDy + 1, 2);
  }

  s.ellipse(skullCx, (yCrown + yMouth) / 2, skullRx, (yMouth - yCrown) / 2 + 1, 3);
  s.poly([
    [eyeX + 2, yBrow], [eyeX - 1, ySnoutTop], [snoutTipX + 2, ySnoutTop],
    [snoutTipX, yNostril - 1], [snoutTipX, yMouth], [skullCx + 2, yMouth], [skullCx + 2, yBrow],
  ], 3);
  s.poly([[snoutTipX + 1, yMouth], [skullCx + 2, yMouth], [skullCx + 1, yJawBot], [snoutTipX + 2, yJawBot]], 5);
  s.hline(snoutTipX + 2, skullCx - 1, yJawBot, 4);
  s.line(skullCx + 1, yJawBot, skullCx + skullRx - 1, yMouth, 2);

  s.line(skullCx - 1, yCrown, skullCx + 2, yCrown, 4);
  s.line(skullCx - 2, yCrown + 1, skullCx + 3, yCrown + 1, 4);
  s.poly([[eyeX - 1, ySnoutTop], [snoutTipX + 2, ySnoutTop], [snoutTipX, yNostril], [snoutTipX + 1, yNostril + 1], [eyeX - 1, ySnoutTop + 1]], 4);
  s.set(snoutTipX + 1, ySnoutTop, 4);
  s.line(snoutTipX + 4, ySnoutTop + 2, eyeX - 1, ySnoutTop + 2, 2);
  s.set(snoutTipX + 2, yNostril - 1, 4);
  s.set(snoutTipX + 3, yNostril - 1, 2);
  s.set(snoutTipX + 2, yNostril, 1);
  s.set(snoutTipX + 3, yNostril, 2);
  s.set(snoutTipX + 1, yNostril + 1, 2);

  s.poly([[skullCx - 1, yMouth], [skullCx + 2, yMouth - 3], [skullCx + 2, yMouth], [skullCx + 1, yJawBot - 1]], 5);
  s.hline(snoutTipX + 1, skullCx - 1, yMouth, 1);
  s.set(skullCx, yMouth - 1, 1);
  s.set(snoutTipX + 2, yMouth + 1, 6);

  s.hline(eyeX - 1, eyeX + 1, yBrow, 4);
  s.rect(eyeX, yEye, eyeX + 1, yEye + 2, 1);
  s.set(eyeX, yEye, 6);

  const h1X = skullCx - 1, h2X = skullCx + 1;
  s.line(h1X, yCrown, h1X + 2, yHornTop + 2, 4);
  s.line(h2X, yCrown, h2X + 2, yCrown - 2, 5);
  s.line(h2X + 2, yCrown - 2, h2X + 4, yHornTop, 5);
  s.line(h2X + 1, yCrown - 1, h2X + 2, yHornTop + 1, 5);
  s.set(h2X + 4, yHornTop, 6);
  s.set(h2X, yCrown + 1, 2);

  const farW = [[6, 17], [5, 18], [4, 17], [4, 16]];
  farW.forEach(([px, py], i) => s.set(px, py, i >= farW.length - 2 ? 6 : 5));
  const nearW = [[9, 17], [10, 18], [11, 18], [12, 17], [13, 16]];
  nearW.forEach(([px, py], i) => s.set(px, py, i >= nearW.length - 2 ? 6 : 5));

  s.scrubDust();
  s.clearBelow(yNeckEnd + 1);
  return s;
}

export function buildYaw22L() {
  return Grid32.fromAscii([
    '................................', // 00
    '..........w............w........', // 01
    '..........h.hh......hh.h........', // 02
    '.........lhh..........hhl.......', // 03
    '..........lh.........hll........', // 04
    '...........lh.......hl..........', // 05
    '........m...lhmmmmmhl...m.......', // 06
    '........ml.mmdlhhlldmmmll.......', // 07
    '.........mlmlllllllmmmlm........', // 08
    '........llmlllllllllmmmll.......', // 09
    '........dmmwkmmmmmwkmmlmd.......', // 10
    '........dmmkkmmmmmkkmmdd........', // 11
    '..........dkkmmmmmkkmd..........', // 12
    '.........mmmllllmmmmmdm.........', // 13
    '........mdmmllllmdmmmmmmm.......', // 14
    '........ddmlllllmmmmmmddd.......', // 15
    '.........dddlllldmmdd...........', // 16
    '....w....dmlkllkmdmmd....w......', // 17
    '....w....hmlllllmdmmh....w......', // 18
    '.....h..hdkmmmmmmmmkdh..h.......', // 19
    '......hh.dmkkkkkkkkmd.hh........', // 20
    '..........dwhhhhwhhd............', // 21
    '...........dlhhhhlld............', // 22
    '.............dddddddd...........', // 23
    '.............dlllllmd...........', // 24
    '.............dhhhhhmd...........', // 25
    '.............dllllmd............', // 26
    '.............dhhhmd.............', // 27
    '................................', // 28
    '................................', // 29
    '................................', // 30
    '................................', // 31
  ], 'YAW_22L');
}

export function buildYaw45L() {
  return Grid32.fromAscii([
    '................................', // 00
    '...............w.......w........', // 01
    '..............h.....h.h.........', // 02
    '.............h.......hhl........', // 03
    '............lh.......hl.........', // 04
    '............lh......hl..........', // 05
    '.............lhmmmmhl.....m.....', // 06
    '............mmdlhlldmm..mll.....', // 07
    '...........mlllllmmmmmllllm.....', // 08
    '..........mlllllllmmmmmmdd......', // 09
    '..........mmmmmmwkmmmmmmll......', // 10
    '.........mmkmmmmkkmmmmmmllmm....', // 11
    '.........mmkmmmmkkmmmmmmmddd....', // 12
    '.........mmmllldmmmmmmmmlm......', // 13
    '........lllllddmmmmmmmmmmllm....', // 14
    '........llllldmmmmmmmmmmmddd....', // 15
    '........dlllldmmmmmmmmmddd......', // 16
    '....w...lkllkdmmwmmmmm..........', // 17
    '....w..hdlddmhmmwmmhmm..........', // 18
    '.....hh.mmmmmmhhmmkhmm..........', // 19
    '.........kkkkkkkkkhhmd..........', // 20
    '.........whhhwhhhhhmd...........', // 21
    '.........llllllllhdmd...........', // 22
    '...............hhhmmmd..........', // 23
    '...............lllmmdh..........', // 24
    '..............hhhmmmd...........', // 25
    '..............lllmmdh...........', // 26
    '..............hhhmd.............', // 27
    '................................', // 28
    '................................', // 29
    '................................', // 30
    '................................', // 31
  ], 'YAW_45L');
}

export function buildYaw68L() {
  return Grid32.fromAscii([
    '................................', // 00
    '................................', // 01
    '.................w....w.........', // 02
    '................h...hl..........', // 03
    '...............h....hh..........', // 04
    '..............lh...hhl..........', // 05
    '...............lh..hl...........', // 06
    '...............mllhl......m.....', // 07
    '..............mllldll...mll.....', // 08
    '.............mllmmmmmmllllm.....', // 09
    '............mmlllmmmmmmmdd......', // 10
    '............mmmwkmmmmmmmll......', // 11
    '............mmmkkmmmmmmmllmm....', // 12
    '............mmmkkmmmmmmmmddd....', // 13
    '........lllllmdmmmmmmmmmlm......', // 14
    '.......lllllddmmmmmmmmmmmllm....', // 15
    '....w..lklkdmmwmmmmmhmmmmddd....', // 16
    '....w.hmdlhmmwmmmmhhmmddd.......', // 17
    '.....h.mmmmhhmmmmhkhmm..........', // 18
    '........kkkkkkkkkkhhmdd.........', // 19
    '.........whhhhhhhhhhmdd.........', // 20
    '.........lllllllllhdmd..........', // 21
    '................lllmmmdh........', // 22
    '................hhhmmmd.........', // 23
    '................llmmmdh.........', // 24
    '................hhmmmd..........', // 25
    '...............llmmmdh..........', // 26
    '..............hhmmmd............', // 27
    '................................', // 28
    '................................', // 29
    '................................', // 30
    '................................', // 31
  ], 'YAW_68L');
}

const YAW_90L = buildYaw90L_SideLocked();
const YAW_68L = buildYaw68L();
const YAW_45L = buildYaw45L();
const YAW_22L = buildYaw22L();
const YAW_0   = buildYaw0_Front08();
const YAW_22R = YAW_22L.mirrorH({ keepTopLeftEyeGlint: true });
const YAW_45R = YAW_45L.mirrorH({ keepTopLeftEyeGlint: true });
const YAW_68R = YAW_68L.mirrorH({ keepTopLeftEyeGlint: true });
const YAW_90R = YAW_90L.mirrorH({ keepTopLeftEyeGlint: true });

// =========================================================================
// 2. EXPRESSION & FX HELPERS ON TOP OF LOCKED CANONICAL POSES
// =========================================================================

function applyFrontEyes(g, mode) {
  if (mode === 'open') return g;
  // Clear eye columns cleanly to mid-scale green before painting expression
  g.rect(11, 10, 12, 12, 3);
  g.rect(19, 10, 20, 12, 3);

  if (mode === 'glanceRight') {
    g.rect(11, 10, 12, 12, 1);
    g.rect(19, 10, 20, 12, 1);
    g.set(12, 10, 6);
    g.set(20, 10, 6);
  } else if (mode === 'glanceDown') {
    // Curious downward-left glance (keeps symmetric eye sockets 100% locked!)
    g.rect(11, 10, 12, 12, 1);
    g.rect(19, 10, 20, 12, 1);
    g.set(11, 11, 6);
    g.set(19, 11, 6);
  } else if (mode === 'halfBlink') {
    g.hline(11, 12, 10, 3);
    g.hline(19, 20, 10, 3);
    g.hline(11, 12, 11, 1);
    g.hline(19, 20, 11, 1);
    g.hline(11, 12, 12, 4);
    g.hline(19, 20, 12, 4);
  } else if (mode === 'closed') {
    g.hline(11, 12, 12, 1);
    g.hline(19, 20, 12, 1);
  } else if (mode === 'sleep') {
    // Relaxed downward-curved closed eyes
    g.hline(11, 12, 12, 1);
    g.hline(19, 20, 12, 1);
    g.set(10, 11, 2);
    g.set(13, 11, 2);
    g.set(18, 11, 2);
    g.set(21, 11, 2);
  } else if (mode === 'happy') {
    // Kawaii ^ ^ squint with lifted cheek highlight underneath
    g.set(10, 11, 1); g.set(11, 10, 1); g.set(12, 10, 1); g.set(13, 11, 1);
    g.set(18, 11, 1); g.set(19, 10, 1); g.set(20, 10, 1); g.set(21, 11, 1);
    g.hline(11, 12, 12, 4);
    g.hline(19, 20, 12, 4);
  } else if (mode === 'halfHappy') {
    // Softening transition out of ^ ^
    g.rect(11, 10, 12, 11, 1);
    g.rect(19, 10, 20, 11, 1);
    g.set(11, 10, 6);
    g.set(19, 10, 6);
    g.hline(11, 12, 12, 4);
    g.hline(19, 20, 12, 4);
  } else if (mode === 'fierce') {
    // Furrowed \ / brows for fire_breath charge-up
    g.set(10, 9, 4); g.set(11, 9, 2); g.set(12, 10, 2); g.set(13, 10, 1);
    g.set(21, 9, 4); g.set(20, 9, 2); g.set(19, 10, 2); g.set(18, 10, 1);
    g.rect(11, 11, 12, 12, 1);
    g.rect(19, 11, 20, 12, 1);
    g.set(11, 11, 6);
    g.set(19, 11, 6);
  }
  return g;
}

function applyFrontMouth(g, mode) {
  if (mode === 'closed') return g;
  if (mode === 'sleepSoft') {
    // Soft serene closed smile without sharp white fang contrast
    g.set(13, 21, 5);
    g.set(18, 21, 5);
  } else if (mode === 'halfOpen') {
    g.set(13, 20, 6);
    g.hline(14, 17, 20, 1);
    g.set(18, 20, 6);
    g.hline(13, 18, 21, 1);
    g.set(13, 22, 4);
    g.hline(14, 17, 22, 5);
    g.set(18, 22, 4);
  } else if (mode === 'wideOpen') {
    // Open enthusiastically upward into y=19..21 so solid jaw (y=22) + dark collar (y=23) never merge with neck!
    g.set(13, 19, 6); // upper left fang
    g.hline(14, 17, 19, 1);
    g.set(18, 19, 6); // upper right fang
    g.hline(13, 18, 20, 1);
    g.set(13, 21, 1);
    g.set(14, 21, 1);
    g.hline(15, 16, 21, 2); // subtle pixel tongue inside open mouth
    g.set(17, 21, 1);
    g.set(18, 21, 1);
    g.set(12, 22, 2);
    g.set(13, 22, 4);
    g.hline(14, 17, 22, 5); // crisp solid golden lower jaw
    g.set(18, 22, 4);
    g.set(19, 22, 2);
  }
  return g;
}

function drawSpeechBubble32(g, frameIdx) {
  // Crisp native 32x32 rounded bubble in top-right pure black space (x=25..31, y=0..4)
  // Stays completely clear of right horn (x<=24, y=1..4) and right ear (x<=24, y=6..8)
  g.hline(26, 30, 0, 5);
  g.set(25, 1, 5); g.set(31, 1, 5);
  g.set(25, 2, 5); g.set(31, 2, 5);
  g.hline(26, 30, 3, 5);
  g.set(26, 4, 5); // tiny tail pointing down-left toward dragon

  // Gentle 8-frame rolling wave across 3 dots (x=26, 28, 30 at y=2)
  const wave = [2, 3, 4, 6, 4, 3, 2, 0];
  const dotXs = [26, 28, 30];
  for (let i = 0; i < 3; i++) {
    const level = wave[(frameIdx - 2 * i + 16) % 8];
    g.set(dotXs[i], 2, level);
  }
}

function drawGlyph(g, ox, oy, rows, level) {
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y].length; x++) {
      if (rows[y][x] === '#') g.set(ox + x, oy + y, level);
    }
  }
}

const SMALL_Z = ['####', '..#.', '.#..', '####'];
const BIG_Z = ['#####', '...#.', '..#..', '.#...', '#####'];

function drawSmokeWisp(g, pts, level) {
  for (const [x, y] of pts) {
    if (g.get(x, y) === 0) g.set(x, y, level);
  }
}

/**
 * Open the jaw organically (compact V-wedge opening, +1px jaw drop, rounded chin — never boxy!)
 * on YAW_45R or YAW_68R for right-facing fire roar.
 * Left-facing roars reuse exact horizontal mirrors with preserved top-left eye glint.
 */
function makeRoarRight45() {
  const g = YAW_45R.clone();
  // Furrowed fierce brow over near eye (x=15..16, y=10..12)
  g.set(14, 9, 2); g.set(15, 9, 2); g.set(16, 10, 2);
  g.set(15, 10, 6); g.set(16, 11, 1);
  // Keep upper lip (y=19) intact; open a natural tapered V-wedge mouth (1px at back -> 2px at front)
  g.set(13, 20, 5); g.set(14, 20, 5);           // cheek-to-jaw hinge
  g.hline(15, 22, 20, 1);                       // upper mouth opening
  g.set(21, 20, 6);                             // crisp upper fang
  g.set(13, 21, 5); g.set(14, 21, 5); g.set(15, 21, 5); // tapered V-hinge closing back of mouth
  g.set(16, 21, 2);                             // subtle throat shadow
  g.hline(17, 22, 21, 1);                       // front mouth opening (only 2px tall!)
  // Compact rounded lower jaw (+1px drop only, tapered tip so never square!)
  g.set(13, 22, 2);
  g.hline(14, 21, 22, 5);
  g.set(20, 22, 6);                             // small lower fang
  g.set(22, 22, 0);                             // clear old square corner
  g.hline(15, 20, 23, 4);                       // smooth rounded chin bevel
  // Sweep far whisker out of direct nozzle so flame stream is unobstructed
  g.set(24, 18, 0); g.set(25, 19, 0); g.set(26, 19, 0); g.set(27, 18, 0); g.set(27, 17, 0);
  return g;
}

function makeRoarRight68() {
  const g = YAW_68R.clone();
  // Furrowed fierce brow over near eye (x=15..16, y=11..13)
  g.set(14, 10, 2); g.set(15, 10, 2); g.set(16, 11, 2);
  g.set(15, 11, 6);
  // Keep upper lip (y=18) intact; compact tapered V-wedge mouth opening (1px back -> 2px front!)
  g.set(13, 19, 5); g.set(14, 19, 5);           // cheek-to-jaw hinge
  g.hline(15, 23, 19, 1);                       // upper mouth opening
  g.set(22, 19, 6);                             // crisp upper fang
  g.set(13, 20, 5); g.set(14, 20, 5); g.set(15, 20, 5); // V-hinge keeps back of mouth naturally closed
  g.set(16, 20, 2);                             // throat depth
  g.hline(17, 23, 20, 1);                       // front mouth opening (only 2px tall!)
  // Compact rounded lower jaw (+1px drop only, tapered chin at y=22 — never boxy!)
  g.set(13, 21, 2);
  g.hline(14, 21, 21, 5);
  g.set(21, 21, 6);                             // small lower fang
  g.set(22, 21, 0);                             // clear square tip
  g.hline(15, 20, 22, 4);                       // rounded chin bevel (stays compact above neck!)
  // Clear far whisker from nozzle
  g.set(25, 17, 0); g.set(26, 18, 0); g.set(27, 17, 0); g.set(27, 16, 0);
  return g;
}

function paintSolidFlame(g, rowsByLevel, sparks = []) {
  // rowsByLevel: array of [level, [[y, x0, x1], ...]] painted outer-to-inner with ZERO checkerboard holes!
  for (const [level, spans] of rowsByLevel) {
    for (const [y, x0, x1] of spans) {
      if (y >= 0 && y <= 27) g.hline(x0, x1, y, level);
    }
  }
  for (const [level, x, y] of sparks) {
    if (y >= 0 && y <= 27) g.set(x, y, level);
  }
}

// =========================================================================
// 3. BUILD ALL 5 SPRITE SHEETS (16 FRAMES EACH)
// =========================================================================

// 3.1 Master Reference Turnaround (4x4 ping-pong -90° <-> +90°)
const REFERENCE_16 = [
  YAW_90L, YAW_68L, YAW_45L, YAW_22L,
  YAW_0,   YAW_22R, YAW_45R, YAW_68R,
  YAW_90R, YAW_68R, YAW_45R, YAW_22R,
  YAW_0,   YAW_22L, YAW_45L, YAW_68L,
];

// 3.2 AWAKE_IDLE (16 frames, rock-solid silhouette, lively eyes, blink & happy ^ ^)
function buildAwakeIdle16() {
  const specs = [
    { eye: 'open' },       // f00 calm alert
    { eye: 'open' },       // f01
    { eye: 'glanceRight' },// f02 gentle glance right
    { eye: 'glanceRight' },// f03
    { eye: 'open' },       // f04 center
    { eye: 'halfBlink' },  // f05 blink down
    { eye: 'closed' },     // f06 full blink
    { eye: 'halfBlink' },  // f07 blink up
    { eye: 'open' },       // f08 alert
    { eye: 'open' },       // f09
    { eye: 'glanceDown' }, // f10 curious downward glance
    { eye: 'glanceDown' }, // f11
    { eye: 'happy' },      // f12 happy ^ ^ smile!
    { eye: 'happy' },      // f13 hold ^ ^
    { eye: 'halfHappy' },  // f14 soften back
    { eye: 'open' },       // f15 calm loop
  ];
  return specs.map(({ eye }) => applyFrontEyes(YAW_0.clone(), eye));
}

// 3.3 TALKING (16 frames, lip-sync + joyful expressions + native 32x32 wave speech bubble)
function buildTalking16() {
  const specs = [
    { eye: 'open',      mouth: 'closed' },   // f00
    { eye: 'open',      mouth: 'halfOpen' }, // f01
    { eye: 'open',      mouth: 'wideOpen' }, // f02
    { eye: 'open',      mouth: 'halfOpen' }, // f03
    { eye: 'open',      mouth: 'wideOpen' }, // f04
    { eye: 'open',      mouth: 'halfOpen' }, // f05
    { eye: 'happy',     mouth: 'wideOpen' }, // f06 enthusiastic happy talk!
    { eye: 'happy',     mouth: 'closed' },   // f07 happy pause
    { eye: 'open',      mouth: 'halfOpen' }, // f08
    { eye: 'happy',     mouth: 'halfOpen' }, // f09
    { eye: 'open',      mouth: 'wideOpen' }, // f10
    { eye: 'happy',     mouth: 'closed' },   // f11
    { eye: 'happy',     mouth: 'halfOpen' }, // f12
    { eye: 'happy',     mouth: 'wideOpen' }, // f13
    { eye: 'open',      mouth: 'halfOpen' }, // f14
    { eye: 'open',      mouth: 'closed' },   // f15 loop
  ];
  return specs.map(({ eye, mouth }, idx) => {
    const g = YAW_0.clone();
    applyFrontEyes(g, eye);
    applyFrontMouth(g, mouth);
    drawSpeechBubble32(g, idx);
    return g;
  });
}

// 3.4 SLEEP_ANIM (16 frames, peaceful closed eyes + drifting Z / z in top-right pure black)
function buildSleepAnim16() {
  const sleepBase = applyFrontMouth(applyFrontEyes(YAW_0.clone(), 'sleep'), 'sleepSoft');
  // Floating Z choreography strictly inside x=26..31, y=0..15 (>=1 full black row between stacked Zs & whisker!)
  const zSchedule = [
    [], // f00 SLEEP_STATIC canonical frame
    [], // f01
    [], // f02
    [[26, 11, SMALL_Z, 2]],                                                   // f03 (11..14)
    [[26, 9, SMALL_Z, 3]],                                                    // f04 (9..12)
    [[26, 6, SMALL_Z, 4],  [26, 12, SMALL_Z, 2]],                             // f05 (6..9, 12..15)
    [[26, 4, BIG_Z, 5],    [26, 11, SMALL_Z, 3]],                             // f06 (4..8, 11..14)
    [[27, 1, BIG_Z, 5],    [26, 8, SMALL_Z, 4]],                              // f07 (1..5, 8..11)
    [[27, 0, BIG_Z, 4],    [26, 6, BIG_Z, 5],    [26, 12, SMALL_Z, 2]],       // f08 peak (0..4, 6..10, 12..15)
    [[27, 0, BIG_Z, 3],    [26, 6, SMALL_Z, 4],  [26, 11, SMALL_Z, 3]],       // f09 (0..4, 6..9, 11..14)
    [[27, 2, BIG_Z, 3],    [26, 9, SMALL_Z, 3]],                              // f10 (2..6, 9..12)
    [[27, 0, BIG_Z, 2],    [26, 6, SMALL_Z, 2]],                              // f11 (0..4, 6..9)
    [[27, 2, SMALL_Z, 2]],                                                    // f12 (2..5)
    [], // f13
    [], // f14
    [], // f15
  ];
  return zSchedule.map((glyphs) => {
    const g = sleepBase.clone();
    for (const [x, y, shape, level] of glyphs) drawGlyph(g, x, y, shape, level);
    return g;
  });
}

// 3.5 FIRE_BREATH (16 frames using our locked turnaround poses + crisp pixel flames & smoke)
function buildFireBreath16() {
  const frames = [];

  // f00: Calm alert YAW_0
  frames.push(YAW_0.clone());

  // f01: Charge-up! Furrowed brows + tiny spark/smoke puffs near cheeks
  {
    const g = applyFrontEyes(YAW_0.clone(), 'fierce');
    drawSmokeWisp(g, [[6, 14], [5, 13], [25, 14], [26, 13]], 2);
    drawSmokeWisp(g, [[7, 15], [24, 15]], 3);
    frames.push(g);
  }

  // f02: Turn slightly right (YAW_22R) + fierce brows + solid ignition flame burst right-down
  {
    const g = YAW_22R.clone();
    g.set(13, 9, 2); g.set(14, 10, 1);
    g.set(20, 9, 2); g.set(19, 10, 1);
    g.rect(15, 20, 20, 21, 1);
    g.set(19, 20, 6);
    g.hline(15, 20, 22, 5);
    g.hline(15, 19, 23, 4);
    paintSolidFlame(g, [
      [3, [[20, 21, 22], [21, 20, 23], [22, 20, 24], [23, 21, 25], [24, 22, 24]]],
      [4, [[21, 21, 22], [22, 21, 23], [23, 22, 24]]],
      [5, [[21, 21, 21], [22, 21, 22], [23, 22, 23]]],
      [6, [[22, 21, 21]]],
    ], [[4, 26, 21], [5, 25, 25]]);
    frames.push(g);
  }

  // f03: Turn right (YAW_45R) + SOLID tapered streaming flame jet shooting RIGHT!
  {
    const g = makeRoarRight45();
    paintSolidFlame(g, [
      [3, [
        [17, 28, 29], [18, 25, 30], [19, 23, 31], [20, 20, 31],
        [21, 19, 31], [22, 22, 30], [23, 25, 29], [24, 27, 28],
      ]],
      [4, [
        [18, 27, 29], [19, 24, 30], [20, 21, 30],
        [21, 19, 30], [22, 23, 29], [23, 26, 28],
      ]],
      [5, [
        [19, 26, 29], [20, 22, 29],
        [21, 20, 29], [22, 24, 27],
      ]],
      [6, [
        [20, 23, 28], [21, 20, 27],
      ]],
    ], [[5, 26, 16], [4, 31, 17], [4, 29, 25]]);
    frames.push(g);
  }

  // f04: Full right roar (YAW_68R) + HUGE SOLID blazing streaming fire plume curling up-right!
  {
    const g = makeRoarRight68();
    paintSolidFlame(g, [
      [3, [
        [14, 28, 30], [15, 27, 31], [16, 25, 31], [17, 24, 31], [18, 23, 31],
        [19, 20, 31], [20, 19, 31], [21, 22, 31], [22, 24, 30], [23, 26, 29],
      ]],
      [4, [
        [15, 28, 30], [16, 26, 30], [17, 25, 30], [18, 24, 30],
        [19, 21, 30], [20, 20, 30], [21, 23, 30], [22, 25, 29],
      ]],
      [5, [
        [17, 27, 29], [18, 25, 29], [19, 22, 29],
        [20, 20, 29], [21, 24, 28],
      ]],
      [6, [
        [18, 26, 28], [19, 23, 28], [20, 20, 27],
      ]],
    ], [[6, 26, 14], [5, 31, 13], [5, 28, 24]]);
    frames.push(g);
  }

  // f05: Sweep FRONT CENTER (YAW_0) + SOLID roaring forward fire column (strictly <= y=27!)
  {
    const g = applyFrontMouth(applyFrontEyes(YAW_0.clone(), 'fierce'), 'wideOpen');
    paintSolidFlame(g, [
      [3, [[20, 14, 17], [21, 13, 18], [22, 12, 19], [23, 11, 20], [24, 11, 20], [25, 11, 20], [26, 12, 19], [27, 13, 18]]],
      [4, [[20, 15, 16], [21, 14, 17], [22, 13, 18], [23, 12, 19], [24, 12, 19], [25, 12, 19], [26, 13, 18], [27, 15, 16]]],
      [5, [[21, 15, 16], [22, 14, 17], [23, 13, 18], [24, 13, 18], [25, 13, 18], [26, 14, 17]]],
      [6, [[22, 15, 16], [23, 14, 17], [24, 14, 17], [25, 15, 16]]],
    ], [[5, 10, 22], [5, 21, 23], [4, 10, 26], [4, 21, 26]]);
    frames.push(g);
  }

  // f06: Sweep LEFT (YAW_45L — exact mirror of f03 with preserved top-left eye glint!)
  frames.push(frames[3].mirrorH({ keepTopLeftEyeGlint: true }));

  // f07: Full LEFT roar phase 1 (YAW_68L — mirror of f04!)
  frames.push(frames[4].mirrorH({ keepTopLeftEyeGlint: true }));

  // f08: Full LEFT roar phase 2 (YAW_68L — crackling alternate SOLID flame tongues!)
  {
    const g = makeRoarRight68();
    paintSolidFlame(g, [
      [3, [
        [14, 29, 31], [15, 26, 31], [16, 24, 31], [17, 23, 31], [18, 23, 31],
        [19, 20, 31], [20, 19, 31], [21, 22, 31], [22, 23, 30], [23, 25, 29], [24, 27, 28],
      ]],
      [4, [
        [15, 28, 30], [16, 26, 30], [17, 24, 30], [18, 24, 30],
        [19, 21, 30], [20, 20, 30], [21, 23, 30], [22, 24, 29], [23, 26, 28],
      ]],
      [5, [
        [16, 27, 29], [17, 26, 29], [18, 25, 29], [19, 22, 29],
        [20, 20, 29], [21, 24, 29], [22, 26, 28],
      ]],
      [6, [
        [18, 26, 28], [19, 23, 28], [20, 20, 28], [21, 25, 27],
      ]],
    ], [[6, 25, 14], [5, 28, 13], [5, 30, 24]]);
    frames.push(g.mirrorH({ keepTopLeftEyeGlint: true }));
  }

  // f09: Pull back LEFT (YAW_45L — solid flame jet subsiding cleanly)
  {
    const g = makeRoarRight45();
    paintSolidFlame(g, [
      [3, [[19, 24, 28], [20, 20, 29], [21, 19, 29], [22, 22, 28], [23, 25, 27]]],
      [4, [[20, 22, 28], [21, 20, 28], [22, 23, 27]]],
      [5, [[20, 24, 26], [21, 20, 27]]],
      [6, [[21, 20, 25]]],
    ], [[4, 29, 18], [4, 30, 22]]);
    frames.push(g.mirrorH({ keepTopLeftEyeGlint: true }));
  }

  // f10: Final center flame puff (YAW_0)
  {
    const g = applyFrontMouth(applyFrontEyes(YAW_0.clone(), 'fierce'), 'halfOpen');
    paintSolidFlame(g, [
      [3, [[21, 14, 17], [22, 13, 18], [23, 13, 18], [24, 14, 17], [25, 15, 16]]],
      [4, [[21, 15, 16], [22, 14, 17], [23, 14, 17], [24, 15, 16]]],
      [5, [[22, 15, 16], [23, 15, 16]]],
      [6, [[22, 15, 16]]],
    ]);
    frames.push(g);
  }

  // f11..f13: Proud happy ^ ^ smile + rising smoke curls on both sides!
  {
    const g = applyFrontEyes(YAW_0.clone(), 'happy');
    drawSmokeWisp(g, [[6, 14], [5, 13], [5, 12], [25, 14], [26, 13], [26, 12]], 3);
    drawSmokeWisp(g, [[6, 13], [25, 13]], 2);
    frames.push(g);
  }
  {
    const g = applyFrontEyes(YAW_0.clone(), 'happy');
    drawSmokeWisp(g, [[5, 11], [4, 10], [5, 9], [4, 8], [26, 11], [27, 10], [26, 9], [27, 8]], 3);
    drawSmokeWisp(g, [[5, 12], [26, 12]], 2);
    frames.push(g);
  }
  {
    const g = applyFrontEyes(YAW_0.clone(), 'happy');
    drawSmokeWisp(g, [[4, 7], [3, 6], [4, 5], [27, 7], [28, 6], [27, 5]], 2);
    drawSmokeWisp(g, [[4, 6], [27, 6]], 3);
    frames.push(g);
  }

  // f14: Softening back + fading top smoke speck
  {
    const g = applyFrontEyes(YAW_0.clone(), 'halfHappy');
    drawSmokeWisp(g, [[3, 4], [4, 3], [28, 4], [27, 3]], 2);
    frames.push(g);
  }

  // f15: Calm neutral YAW_0 (seamless loop back to f00)
  frames.push(YAW_0.clone());

  return frames;
}

// =========================================================================
// 4. VERIFICATION GUARDRAILS + RENDERING (PNG 4x4 + OLED GIF + CONTACT SHEET)
// =========================================================================

function verifySheet(name, frames, { checkStaticSilhouette = false } = {}) {
  if (frames.length !== 16) throw new Error(`${name}: expected 16 frames, got ${frames.length}`);

  let bannerViolations = 0;
  let invalidLevels = 0;
  for (let f = 0; f < 16; f++) {
    const g = frames[f];
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const c = g.get(x, y);
        if (c < 0 || c > 6) invalidLevels++;
        if (y >= 28 && c !== 0) bannerViolations++;
      }
    }
  }

  let hornsEdgeBlinking = 0;
  let neckEdgeBlinking = 0;
  if (checkStaticSilhouette) {
    for (let f = 0; f < 16; f++) {
      const a = frames[f];
      const b = frames[(f + 1) % 16];
      // Horns zone (x=7..24, y=0..6) excluding speech/Zzz right zone x>=25
      for (let y = 0; y <= 6; y++) {
        for (let x = 7; x <= 24; x++) {
          if ((a.get(x, y) > 0) !== (b.get(x, y) > 0)) hornsEdgeBlinking++;
        }
      }
      // Lower neck zone (x=11..20, y=24..27)
      for (let y = 24; y <= 27; y++) {
        for (let x = 11; x <= 20; x++) {
          if ((a.get(x, y) > 0) !== (b.get(x, y) > 0)) neckEdgeBlinking++;
        }
      }
    }
  }

  let activeDiffFrames = 0;
  for (let f = 1; f < 16; f++) {
    let diff = 0;
    for (let i = 0; i < 32 * 28; i++) {
      if (frames[f].data[i] !== frames[0].data[i]) diff++;
    }
    if (diff >= 2) activeDiffFrames++;
  }

  if (bannerViolations > 0) throw new Error(`${name}: ${bannerViolations} pixels violated banner safety zone y=28..31!`);
  if (invalidLevels > 0) throw new Error(`${name}: ${invalidLevels} invalid palette indices!`);
  if (hornsEdgeBlinking > 0 || neckEdgeBlinking > 0) {
    throw new Error(`${name}: silhouette wobble detected (horns=${hornsEdgeBlinking}, neck=${neckEdgeBlinking})`);
  }
  if (activeDiffFrames < 6) {
    throw new Error(`${name}: animation looks frozen (only ${activeDiffFrames} differing frames)`);
  }

  return { bannerViolations, hornsEdgeBlinking, neckEdgeBlinking, activeDiffFrames };
}

function render4x4Buffer(frames, palette, channels = 1) {
  const CELL = 256;
  const FULL = 1024;
  const buf = Buffer.alloc(FULL * FULL * channels);

  for (let i = 0; i < 16; i++) {
    const r = Math.floor(i / 4);
    const c = i % 4;
    const g = frames[i];
    const ox = c * CELL;
    const oy = r * CELL;
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const rgb = palette[g.get(x, y)];
        for (let dy = 0; dy < 8; dy++) {
          for (let dx = 0; dx < 8; dx++) {
            const off = ((oy + y * 8 + dy) * FULL + ox + x * 8 + dx) * channels;
            if (channels === 1) buf[off] = rgb[0];
            else { buf[off] = rgb[0]; buf[off + 1] = rgb[1]; buf[off + 2] = rgb[2]; }
          }
        }
      }
    }
  }
  return buf;
}

function encodeGif89a(frames4Bit, width, height, delaysMs, contrast = 1.0) {
  const chunks = [];
  const pushBytes = (...b) => chunks.push(Buffer.from(b));
  chunks.push(Buffer.from('GIF89a', 'ascii'));

  const lsd = Buffer.alloc(7);
  lsd.writeUInt16LE(width, 0);
  lsd.writeUInt16LE(height, 2);
  lsd[4] = 0xb3;
  chunks.push(lsd);

  const gct = Buffer.alloc(16 * 3);
  for (let i = 0; i < 16; i++) {
    const v = Math.min(255, Math.max(0, Math.round(i * 17 * contrast)));
    gct[i * 3] = v; gct[i * 3 + 1] = v; gct[i * 3 + 2] = v;
  }
  chunks.push(gct);
  chunks.push(Buffer.from([0x21, 0xff, 0x0b, 0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03, 0x01, 0x00, 0x00, 0x00]));

  for (let f = 0; f < frames4Bit.length; f++) {
    const pixels = frames4Bit[f];
    const delayCs = Math.max(2, Math.round((delaysMs[f] ?? 150) / 10));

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
    const encoded = [];
    let bitBuf = 0, bitCount = 0;
    const emit = (code, bits) => {
      bitBuf |= code << bitCount;
      bitCount += bits;
      while (bitCount >= 8) { encoded.push(bitBuf & 0xff); bitBuf >>= 8; bitCount -= 8; }
    };
    let codeSize = 5, nextCode = 18;
    let dict = new Map();
    emit(clearCode, codeSize);
    let prefix = pixels[0];
    for (let i = 1; i < pixels.length; i++) {
      const k = pixels[i];
      const key = (prefix << 8) | k;
      const hit = dict.get(key);
      if (hit !== undefined) {
        prefix = hit;
      } else {
        emit(prefix, codeSize);
        if (nextCode < 4096) {
          dict.set(key, nextCode);
          if (nextCode === 1 << codeSize && codeSize < 12) codeSize++;
          nextCode++;
        } else {
          emit(clearCode, codeSize);
          dict = new Map();
          codeSize = 5;
          nextCode = 18;
        }
        prefix = k;
      }
    }
    emit(prefix, codeSize);
    emit(eoiCode, codeSize);
    if (bitCount > 0) encoded.push(bitBuf & 0xff);
    for (let off = 0; off < encoded.length; off += 255) {
      const len = Math.min(255, encoded.length - off);
      chunks.push(Buffer.from([len, ...encoded.slice(off, off + len)]));
    }
    pushBytes(0x00);
  }
  pushBytes(0x3b);
  return Buffer.concat(chunks);
}

function framesToGif384(frames) {
  return frames.map((g) => {
    const px384 = new Uint8Array(384 * 384);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const level = Math.round(OLED_PAL[g.get(x, y)][0] / 17);
        if (level === 0) continue;
        for (let dy = 0; dy < 12; dy++) {
          const row = (y * 12 + dy) * 384 + x * 12;
          for (let dx = 0; dx < 12; dx++) px384[row + dx] = level;
        }
      }
    }
    return px384;
  });
}

async function renderContactSheet(sheets) {
  // 4 rows (awake_idle, talking, fire_breath, sleep_anim) × 6 representative keyframes, 6x scale (192x192)
  const picksBySheet = {
    awake_idle:  [0, 2, 5, 6, 10, 12],
    talking:     [0, 1, 2, 6, 7, 13],
    fire_breath: [1, 3, 4, 5, 7, 12],
    sleep_anim:  [0, 3, 6, 8, 9, 11],
  };
  const SCALE = 6;
  const TILE = 32 * SCALE; // 192
  const GAP = 6;
  const COLS = 6;
  const ROWS = 4;
  const W = COLS * TILE + (COLS + 1) * GAP;
  const H = ROWS * TILE + (ROWS + 1) * GAP;
  const buf = Buffer.alloc(W * H * 3, 38);

  const names = ['awake_idle', 'talking', 'fire_breath', 'sleep_anim'];
  for (let r = 0; r < ROWS; r++) {
    const name = names[r];
    const frames = sheets[name];
    const picks = picksBySheet[name];
    const oy = GAP + r * (TILE + GAP);
    for (let c = 0; c < COLS; c++) {
      const g = frames[picks[c]];
      const ox = GAP + c * (TILE + GAP);
      for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 32; x++) {
          const rgb = OLED_PAL[g.get(x, y)];
          for (let dy = 0; dy < SCALE; dy++) {
            for (let dx = 0; dx < SCALE; dx++) {
              const off = ((oy + y * SCALE + dy) * W + ox + x * SCALE + dx) * 3;
              buf[off] = rgb[0]; buf[off + 1] = rgb[1]; buf[off + 2] = rgb[2];
            }
          }
        }
      }
    }
  }
  const outPath = path.join(PREVIEW_DIR, 'all_sprites_contact_sheet.png');
  await sharp(buf, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(outPath);
  return outPath;
}

// =========================================================================
// 5. MAIN EXECUTION
// =========================================================================

await fs.mkdir(ASSETS_RAW, { recursive: true });
await fs.mkdir(PREVIEW_DIR, { recursive: true });
await fs.mkdir(REF_PROPOSALS_DIR, { recursive: true });

const SHEETS = {
  reference_4x4: {
    frames: REFERENCE_16,
    delaysMs: [240, 120, 120, 120, 200, 120, 120, 120, 240, 120, 120, 120, 200, 120, 120, 120],
    contrast: 1.0,
    checkStaticSilhouette: false,
  },
  awake_idle: {
    frames: buildAwakeIdle16(),
    delaysMs: [550, 240, 240, 240, 220, 90, 110, 140, 480, 240, 240, 240, 420, 320, 200, 420],
    contrast: 1.0,
    checkStaticSilhouette: true,
  },
  talking: {
    frames: buildTalking16(),
    delaysMs: new Array(16).fill(150),
    contrast: 1.0,
    checkStaticSilhouette: true,
  },
  fire_breath: {
    frames: buildFireBreath16(),
    delaysMs: [260, 260, 120, 120, 140, 130, 120, 120, 140, 130, 150, 260, 260, 260, 220, 280],
    contrast: 1.0,
    checkStaticSilhouette: false,
  },
  sleep_anim: {
    frames: buildSleepAnim16(),
    delaysMs: [480, 280, 280, 240, 240, 240, 240, 240, 320, 240, 240, 240, 240, 280, 280, 480],
    contrast: 0.55,
    checkStaticSilhouette: true,
  },
};

for (const [name, cfg] of Object.entries(SHEETS)) {
  const report = verifySheet(name, cfg.frames, { checkStaticSilhouette: cfg.checkStaticSilhouette });
  const pngBuf = render4x4Buffer(cfg.frames, OLED_PAL, 1);
  const pngOut = path.join(ASSETS_RAW, `${name}.png`);
  await sharp(pngBuf, { raw: { width: 1024, height: 1024, channels: 1 } })
    .png({ compressionLevel: 9 })
    .toFile(pngOut);

  const gifOut = path.join(PREVIEW_DIR, `${name}_oled.gif`);
  await fs.writeFile(gifOut, encodeGif89a(framesToGif384(cfg.frames), 384, 384, cfg.delaysMs, cfg.contrast));

  console.log(`[OK] ${name.padEnd(14)} -> assets/raw/${name}.png | verify:`, JSON.stringify(report));
}

// Keep color companion of reference_4x4 synced
const colorBuf = render4x4Buffer(REFERENCE_16, COLOR_PAL, 3);
await sharp(colorBuf, { raw: { width: 1024, height: 1024, channels: 3 } })
  .png({ compressionLevel: 9 })
  .toFile(path.join(REF_PROPOSALS_DIR, 'reference_4x4_color.png'));

const contactPath = await renderContactSheet({
  awake_idle: SHEETS.awake_idle.frames,
  talking: SHEETS.talking.frames,
  fire_breath: SHEETS.fire_breath.frames,
  sleep_anim: SHEETS.sleep_anim.frames,
});
console.log('[OK] contact sheet ->', path.relative(ROOT, contactPath));
