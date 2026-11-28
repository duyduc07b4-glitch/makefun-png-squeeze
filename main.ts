// Entry for make.fun bounty png-squeeze-01-run-20261127,
// "Squeeze screenshots into the smallest PNG, 27 November 2026".
//
// Reads every instance under $MAKEFUN_INPUT_DIR (default /input), re-encodes
// its screenshot losslessly with squeeze.mjs (colour-type reduction, per-row
// MSAD filter choice, deflate level 9), and writes the answer PNG to
// $MAKEFUN_OUTPUT_DIR/<id>/image.png (default /output). The house baseline
// (fixed-paeth 1.0.0) always writes colour type 6 with Paeth on every row;
// this entry beats it by shrinking the pixel layout before filtering and by
// choosing each row's filter on the data.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeInput, squeeze } from './squeeze.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const image = decodeInput(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'image.png'), squeeze(image.rgba, image.width, image.height));
}
