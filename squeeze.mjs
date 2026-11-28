// squeeze.mjs — a lossless PNG re-encoder for png-squeeze-01 (make.fun).
//
// Strategy against the house baseline (fixed-paeth 1.0.0: colour type 6 always,
// Paeth on every row, one deflate at level 9 / default strategy):
//   1. Reduce the colour type to the smallest layout that still round-trips
//      every pixel exactly: palette (type 3, +tRNS) when the image holds at
//      most 256 distinct RGBA values, grey (type 0) or grey+alpha (type 4)
//      when every pixel has r == g == b, RGB (type 2) when fully opaque,
//      RGBA (type 6) otherwise.
//   2. Filter each row with the filter that minimises the sum of absolute
//      signed filtered bytes (MSAD heuristic), and also build the all-Paeth
//      variant; deflate both and keep the smaller stream.
//   3. Try zlib's Z_FILTERED strategy as well as the default on the smaller
//      layouts. Every choice depends only on the input bytes, so two runs
//      write identical files.

import { deflateSync, inflateSync, constants } from 'node:zlib';

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

// ---------------------------------------------------------------- CRC-32
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(bytes, start = 0, end = bytes.length) {
  let c = -1;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(data.length + 12);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

function ihdr(width, height, colourType) {
  const d = new Uint8Array(13);
  const dv = new DataView(d.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  d[8] = 8; // bit depth
  d[9] = colourType;
  return d;
}

function pngOf(parts) {
  let total = SIGNATURE.length;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  out.set(SIGNATURE, 0);
  let pos = SIGNATURE.length;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

// ---------------------------------------------------------------- decode
// The contest's inputs are stored PNGs: colour type 6, bit depth 8, rows
// unfiltered. The unfilter below handles all five filter types anyway.
export function decodeInput(bytes) {
  let pos = SIGNATURE.length;
  let width = 0;
  let height = 0;
  let colourType = -1;
  const idat = [];
  let idatLen = 0;
  while (pos < bytes.length) {
    const len = new DataView(bytes.buffer, bytes.byteOffset + pos).getUint32(0);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const dataStart = pos + 8;
    if (type === 'IHDR') {
      const dv = new DataView(bytes.buffer, bytes.byteOffset + dataStart);
      width = dv.getUint32(0);
      height = dv.getUint32(4);
      if (bytes[dataStart + 8] !== 8) throw new Error('input bit depth is not 8');
      colourType = bytes[dataStart + 9];
    } else if (type === 'IDAT') {
      idat.push(bytes.subarray(dataStart, dataStart + len));
      idatLen += len;
    } else if (type === 'IEND') {
      break;
    }
    pos = dataStart + len + 4;
  }
  if (colourType !== 6) throw new Error(`input colour type is ${colourType}, not 6`);
  const joined = new Uint8Array(idatLen);
  let off = 0;
  for (const part of idat) {
    joined.set(part, off);
    off += part.length;
  }
  const raw = inflateSync(joined);
  const bpp = 4;
  const rowBytes = width * bpp;
  const rgba = new Uint8Array(rowBytes * height);
  let rp = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rp++];
    const rowStart = y * rowBytes;
    const prevStart = rowStart - rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const v = raw[rp++];
      const left = x >= bpp ? rgba[rowStart + x - bpp] : 0;
      const up = y > 0 ? rgba[prevStart + x] : 0;
      const upLeft = y > 0 && x >= bpp ? rgba[prevStart + x - bpp] : 0;
      let recon;
      switch (filter) {
        case 0: recon = v; break;
        case 1: recon = v + left; break;
        case 2: recon = v + up; break;
        case 3: recon = v + ((left + up) >> 1); break;
        case 4: recon = v + paeth(left, up, upLeft); break;
        default: throw new Error(`bad filter ${filter}`);
      }
      rgba[rowStart + x] = recon & 0xff;
    }
  }
  return { rgba, width, height };
}

// ---------------------------------------------------------------- filters
function paeth(left, above, upLeft) {
  const p = left + above - upLeft;
  const pLeft = Math.abs(p - left);
  const pAbove = Math.abs(p - above);
  const pUpLeft = Math.abs(p - upLeft);
  if (pLeft <= pAbove && pLeft <= pUpLeft) return left;
  if (pAbove <= pUpLeft) return above;
  return upLeft;
}

/** Write row `y` of `data` filtered by `filter` into `out` at `outPos`. */
function filterRow(data, y, rowBytes, bpp, filter, out, outPos) {
  const rowStart = y * rowBytes;
  const prevStart = rowStart - rowBytes;
  for (let x = 0; x < rowBytes; x++) {
    const v = data[rowStart + x];
    const left = x >= bpp ? data[rowStart + x - bpp] : 0;
    const up = y > 0 ? data[prevStart + x] : 0;
    const upLeft = y > 0 && x >= bpp ? data[prevStart + x - bpp] : 0;
    let pred = 0;
    switch (filter) {
      case 0: pred = 0; break;
      case 1: pred = left; break;
      case 2: pred = up; break;
      case 3: pred = (left + up) >> 1; break;
      case 4: pred = paeth(left, up, upLeft); break;
    }
    out[outPos + x] = (v - pred) & 0xff;
  }
}

/** MSAD cost of one filtered row held in `buf` at `pos` (signed-byte sum). */
function rowCost(buf, pos, rowBytes) {
  let cost = 0;
  for (let x = 0; x < rowBytes; x++) {
    const v = buf[pos + x];
    cost += v < 128 ? v : 256 - v;
  }
  return cost;
}

/** All rows filtered by Paeth. */
function filteredPaeth(data, width, height, bpp) {
  const rowBytes = width * bpp;
  const out = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const pos = y * (rowBytes + 1);
    out[pos] = 4;
    filterRow(data, y, rowBytes, bpp, 4, out, pos + 1);
  }
  return out;
}

/** Each row filtered by its MSAD-cheapest filter. */
function filteredMsad(data, width, height, bpp) {
  const rowBytes = width * bpp;
  const out = new Uint8Array((rowBytes + 1) * height);
  const scratch = new Uint8Array(rowBytes);
  for (let y = 0; y < height; y++) {
    const pos = y * (rowBytes + 1);
    let bestFilter = 0;
    let bestCost = Infinity;
    for (let f = 0; f <= 4; f++) {
      filterRow(data, y, rowBytes, bpp, f, scratch, 0);
      const c = rowCost(scratch, 0, rowBytes);
      if (c < bestCost) {
        bestCost = c;
        bestFilter = f;
      }
    }
    out[pos] = bestFilter;
    filterRow(data, y, rowBytes, bpp, bestFilter, out, pos + 1);
  }
  return out;
}

// ---------------------------------------------------------------- layout
/** One palette layout for the given colour order (array of RGBA keys). */
function paletteLayout(rgba, pixels, orderedKeys) {
  const index = new Map();
  orderedKeys.forEach((key, idx) => index.set(key, idx));
  const n = orderedKeys.length;
  const plte = new Uint8Array(n * 3);
  const alphas = new Uint8Array(n);
  orderedKeys.forEach((key, idx) => {
    plte[idx * 3] = (key >>> 24) & 0xff;
    plte[idx * 3 + 1] = (key >>> 16) & 0xff;
    plte[idx * 3 + 2] = (key >>> 8) & 0xff;
    alphas[idx] = key & 0xff;
  });
  const data = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const key = ((rgba[i * 4] << 24) | (rgba[i * 4 + 1] << 16) | (rgba[i * 4 + 2] << 8) | rgba[i * 4 + 3]) >>> 0;
    data[i] = index.get(key);
  }
  let trns = null;
  let lastAlpha = -1;
  for (let i = 0; i < n; i++) if (alphas[i] !== 255) lastAlpha = i;
  if (lastAlpha >= 0) trns = alphas.subarray(0, lastAlpha + 1);
  return { colourType: 3, bpp: 1, data, plte, trns };
}

/**
 * Candidate exact layouts for the image (usually one; two for palette
 * images, where the palette order changes how well the indices filter:
 * first-occurrence order suits flat UI art, key-sorted order keeps
 * gradients and grey ramps numerically local so Sub/Paeth predict well).
 * Each layout is { colourType, bpp, data, plte, trns } with data the
 * unfiltered rows in that layout (no filter bytes).
 */
function chooseLayouts(rgba, width, height) {
  const pixels = width * height;
  const colourIndex = new Map();
  let paletteOverflow = false;
  let allOpaque = true;
  let allGrey = true;
  for (let i = 0; i < pixels; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const a = rgba[i * 4 + 3];
    if (a !== 255) allOpaque = false;
    if (r !== g || g !== b) allGrey = false;
    if (!paletteOverflow) {
      const key = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
      if (!colourIndex.has(key)) {
        if (colourIndex.size >= 256) paletteOverflow = true;
        else colourIndex.set(key, colourIndex.size);
      }
    }
  }

  if (!paletteOverflow) {
    const firstOccurrence = [...colourIndex.keys()];
    const keySorted = [...firstOccurrence].sort((x, y) => x - y);
    return [paletteLayout(rgba, pixels, firstOccurrence), paletteLayout(rgba, pixels, keySorted)];
  }

  if (allGrey) {
    if (allOpaque) {
      const data = new Uint8Array(pixels);
      for (let i = 0; i < pixels; i++) data[i] = rgba[i * 4];
      return [{ colourType: 0, bpp: 1, data, plte: null, trns: null }];
    }
    const data = new Uint8Array(pixels * 2);
    for (let i = 0; i < pixels; i++) {
      data[i * 2] = rgba[i * 4];
      data[i * 2 + 1] = rgba[i * 4 + 3];
    }
    return [{ colourType: 4, bpp: 2, data, plte: null, trns: null }];
  }

  if (allOpaque) {
    const data = new Uint8Array(pixels * 3);
    for (let i = 0; i < pixels; i++) {
      data[i * 3] = rgba[i * 4];
      data[i * 3 + 1] = rgba[i * 4 + 1];
      data[i * 3 + 2] = rgba[i * 4 + 2];
    }
    return [{ colourType: 2, bpp: 3, data, plte: null, trns: null }];
  }

  return [{ colourType: 6, bpp: 4, data: rgba, plte: null, trns: null }];
}

// ---------------------------------------------------------------- encode
/** Re-encode an RGBA image as the smallest PNG we can build deterministically. */
export function squeeze(rgba, width, height) {
  const strategies = [constants.Z_DEFAULT_STRATEGY, constants.Z_FILTERED];
  let best = null;
  let bestLayout = null;
  for (const layout of chooseLayouts(rgba, width, height)) {
    const { bpp, data } = layout;
    const variants = [filteredMsad(data, width, height, bpp), filteredPaeth(data, width, height, bpp)];
    for (const filtered of variants) {
      for (const strategy of strategies) {
        const compressed = deflateSync(filtered, { level: 9, strategy });
        if (best === null || compressed.length < best.length) {
          best = compressed;
          bestLayout = layout;
        }
      }
    }
  }

  const parts = [chunk('IHDR', ihdr(width, height, bestLayout.colourType))];
  if (bestLayout.plte) parts.push(chunk('PLTE', bestLayout.plte));
  if (bestLayout.trns) parts.push(chunk('tRNS', bestLayout.trns));
  parts.push(chunk('IDAT', new Uint8Array(best)));
  parts.push(chunk('IEND', new Uint8Array(0)));
  return pngOf(parts);
}
