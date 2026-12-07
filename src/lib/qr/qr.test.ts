import { describe, expect, it } from "vitest";
import { encodeQr, formatInfoBitsM, qrSvgPath, type QrMatrix } from "./qr";

// Independent ISO/IEC 18004 verifier (reads format info, unmasks, de-interleaves, checks RS
// syndromes over GF(256), and decodes Byte-mode UTF-8 payload) so every generated QR matrix is
// proven scannable end-to-end.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    EXP[i + 255] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
})();

const gfMul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

const ALIGN: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

const BLOCKS_M: Record<
  number,
  { ec: number; g1Blocks: number; g1Data: number; g2Blocks: number; g2Data: number }
> = {
  1: { ec: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0 },
  2: { ec: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0 },
  3: { ec: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0 },
  4: { ec: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0 },
  5: { ec: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0 },
  6: { ec: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0 },
  7: { ec: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0 },
  8: { ec: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39 },
  9: { ec: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37 },
  10: { ec: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44 },
};

function decodeQrM(qr: QrMatrix): string {
  const n = qr.size;
  const version = (n - 17) / 4;
  expect(Number.isInteger(version)).toBe(true);

  // 1. Read both 15-bit format copies and verify they agree.
  const tlCoords: [number, number][] = [
    [8, 0],
    [8, 1],
    [8, 2],
    [8, 3],
    [8, 4],
    [8, 5],
    [8, 7],
    [8, 8],
    [7, 8],
    [5, 8],
    [4, 8],
    [3, 8],
    [2, 8],
    [1, 8],
    [0, 8],
  ];
  let fmt1 = 0;
  for (const [r, c] of tlCoords) fmt1 = (fmt1 << 1) | (qr.modules[r][c] ? 1 : 0);

  let fmt2 = 0;
  for (let i = 0; i < 7; i++) fmt2 = (fmt2 << 1) | (qr.modules[n - 1 - i][8] ? 1 : 0);
  for (let i = 0; i < 8; i++) fmt2 = (fmt2 << 1) | (qr.modules[8][n - 8 + i] ? 1 : 0);
  expect(fmt2).toBe(fmt1);
  expect(qr.modules[n - 8][8]).toBe(true); // dark module

  const unmaskedFmt = fmt1 ^ 0x5412;
  const ecIndicator = (unmaskedFmt >>> 13) & 0b11;
  const mask = (unmaskedFmt >>> 10) & 0b111;
  expect(ecIndicator).toBe(0b00); // Level M

  // 2. Mark function modules.
  const isFunc = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const markFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r >= 0 && r < n && c >= 0 && c < n) isFunc[r][c] = true;
      }
    }
  };
  markFinder(0, 0);
  markFinder(0, n - 7);
  markFinder(n - 7, 0);
  for (let i = 8; i < n - 8; i++) {
    isFunc[6][i] = true;
    isFunc[i][6] = true;
  }
  for (const r of ALIGN[version] ?? []) {
    for (const c of ALIGN[version] ?? []) {
      if ((r < 9 && c < 9) || (r < 9 && c > n - 10) || (r > n - 10 && c < 9)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) isFunc[r + dr][c + dc] = true;
      }
    }
  }
  for (const [r, c] of tlCoords) isFunc[r][c] = true;
  for (let i = 0; i < 8; i++) isFunc[n - 1 - i][8] = true;
  for (let i = 0; i < 8; i++) isFunc[8][n - 8 + i] = true;
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      isFunc[a][b] = true;
      isFunc[b][a] = true;
    }
  }

  const maskFn = (r: number, c: number) => {
    switch (mask) {
      case 0:
        return (r + c) % 2 === 0;
      case 1:
        return r % 2 === 0;
      case 2:
        return c % 3 === 0;
      case 3:
        return (r + c) % 3 === 0;
      case 4:
        return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5:
        return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default:
        return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  };

  // 3. Read raw bits along the zigzag scan.
  const bits: number[] = [];
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (isFunc[r][c]) continue;
        const raw = qr.modules[r][c] !== maskFn(r, c);
        bits.push(raw ? 1 : 0);
      }
    }
    upward = !upward;
  }

  const spec = BLOCKS_M[version];
  const totalBlocks = spec.g1Blocks + spec.g2Blocks;
  const totalData = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
  const totalCw = totalData + totalBlocks * spec.ec;
  const cw = new Uint8Array(totalCw);
  for (let i = 0; i < totalCw; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    cw[i] = b;
  }

  // 4. De-interleave blocks and verify Reed-Solomon syndromes are all zero.
  const dataBlocks: number[][] = Array.from({ length: totalBlocks }, () => []);
  const ecBlocks: number[][] = Array.from({ length: totalBlocks }, () => []);
  let pos = 0;
  const maxData = Math.max(spec.g1Data, spec.g2Data);
  for (let col = 0; col < maxData; col++) {
    for (let blk = 0; blk < totalBlocks; blk++) {
      const blkLen = blk < spec.g1Blocks ? spec.g1Data : spec.g2Data;
      if (col < blkLen) dataBlocks[blk].push(cw[pos++]);
    }
  }
  for (let col = 0; col < spec.ec; col++) {
    for (let blk = 0; blk < totalBlocks; blk++) {
      ecBlocks[blk].push(cw[pos++]);
    }
  }

  for (let blk = 0; blk < totalBlocks; blk++) {
    const full = [...dataBlocks[blk], ...ecBlocks[blk]];
    for (let rootIdx = 0; rootIdx < spec.ec; rootIdx++) {
      const alpha = EXP[rootIdx];
      let evalAcc = 0;
      for (const coeff of full) {
        evalAcc = gfMul(evalAcc, alpha) ^ coeff;
      }
      expect(evalAcc, `RS syndrome root ${rootIdx} in block ${blk}`).toBe(0);
    }
  }

  // 5. Decode Byte-mode bit stream.
  const dataStream = dataBlocks.flat();
  const dataBits: number[] = [];
  for (const b of dataStream) {
    for (let k = 7; k >= 0; k--) dataBits.push((b >>> k) & 1);
  }
  const readBits = (at: number, len: number) => {
    let v = 0;
    for (let i = 0; i < len; i++) v = (v << 1) | dataBits[at + i];
    return v;
  };
  expect(readBits(0, 4)).toBe(0b0100);
  const countBits = version >= 10 ? 16 : 8;
  const byteCount = readBits(4, countBits);
  const out = new Uint8Array(byteCount);
  for (let i = 0; i < byteCount; i++) {
    out[i] = readBits(4 + countBits + i * 8, 8);
  }
  return new TextDecoder().decode(out);
}

describe("ISO/IEC 18004 QR encoder", () => {
  it("matches ISO Annex C Table C.1 format sequences for Error Correction Level M", () => {
    expect(formatInfoBitsM(0)).toBe(0x5412);
    expect(formatInfoBitsM(1)).toBe(0x5125);
    expect(formatInfoBitsM(2)).toBe(0x5e7c);
    expect(formatInfoBitsM(3)).toBe(0x5b4b);
    expect(formatInfoBitsM(4)).toBe(0x45f9);
    expect(formatInfoBitsM(5)).toBe(0x40ce);
    expect(formatInfoBitsM(6)).toBe(0x4f97);
    expect(formatInfoBitsM(7)).toBe(0x4aa0);
  });

  it("encodes Microsoft device-code URLs and multi-block payloads (including Versions 9–10 16-bit counts) with zero RS syndrome error", () => {
    const v9Url = `https://www.microsoft.com/link?otc=V9QR2026&ctx=${"a".repeat(120)}`; // 168 bytes -> Version 9
    const v10Url = `https://www.microsoft.com/link?otc=V10Q2026&ctx=${"b".repeat(158)}`; // 206 bytes -> Version 10 (16-bit count)
    const v10MaxUrl = `https://www.microsoft.com/link?otc=MAX102026&ctx=${"c".repeat(164)}`; // 213 bytes -> Version 10 max
    const samples = [
      "CLDE2026",
      "https://www.microsoft.com/link",
      "https://www.microsoft.com/link?otc=MNCGK7B2",
      "https://login.live.com/oauth20_remoteconnect.srf?otc=ABCD-1234",
      "https://www.microsoft.com/link?otc=WXYZ9876&source=clade-launcher-device-flow-test-v7",
      `https://www.microsoft.com/link?otc=LONG2026&extra=${"x".repeat(95)}`,
      v9Url,
      v10Url,
      v10MaxUrl,
    ];
    for (const text of samples) {
      const matrix = encodeQr(text);
      expect(decodeQrM(matrix)).toBe(text);
    }
    expect(encodeQr(v9Url).size).toBe(53); // Version 9 = 21 + 4 * 8
    expect(encodeQr(v10Url).size).toBe(57); // Version 10 = 21 + 4 * 9
    expect(() => encodeQr(`${v10MaxUrl}x`)).toThrow(/exceeds Version 10/);
  });

  it("renders a compact SVG path with default 4-module quiet-zone margin", () => {
    const matrix = encodeQr("https://www.microsoft.com/link?otc=MNCGK7B2");
    const defaultSvg = qrSvgPath(matrix);
    expect(defaultSvg.viewBoxSize).toBe(matrix.size + 8);
    expect(defaultSvg.path).toContain("M4 4h7v1h-7z"); // top edge of top-left 7x7 finder shifted by default margin=4

    const customSvg = qrSvgPath(matrix, 3);
    expect(customSvg.viewBoxSize).toBe(matrix.size + 6);
    expect(customSvg.path).toContain("M3 3h7v1h-7z");
  });
});
