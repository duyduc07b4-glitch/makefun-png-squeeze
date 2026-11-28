[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/duyduc07b4-glitch/makefun-png-squeeze/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/duyduc07b4-glitch/makefun-png-squeeze/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

# png-squeeze — squeeze screenshots into the smallest PNG

Entry for the make.fun bounty **png-squeeze-01-run-20261127** ("Squeeze
screenshots into the smallest PNG, 27 November 2026", $100 USDC in escrow,
50 paid places).

The house baseline (fixed-paeth 1.0.0) writes every screenshot the same way:
colour type 6 (RGBA), Paeth filter on every row, one deflate at level 9.
This entry beats it on the same lossless terms — every pixel, including a
fully transparent pixel's colour, decodes exactly — by shrinking the data
before and during compression:

1. **Colour-type reduction.** The image is written in the smallest layout
that still round-trips exactly: palette (type 3, with tRNS) when it holds
at most 256 distinct RGBA values, grey (type 0) or grey+alpha (type 4)
when every pixel has r == g == b, RGB (type 2) when fully opaque, and
RGBA (type 6) only when nothing smaller is exact.
2. **Per-row filter choice.** Each row is filtered with the filter that
minimises the sum of absolute signed filtered bytes (the MSAD heuristic);
the all-Paeth stream is built too, and both are deflated — the smaller
stream wins.
3. **Deflate trials.** Level 9 with the default strategy, plus the
Z_FILTERED strategy on smaller streams. Every choice depends only on the
input bytes, so two runs write identical files.

## Layout

- `main.ts` — the harness driver (`node /bot/main.ts`): reads
`$MAKEFUN_INPUT_DIR/<id>/image.png`, writes
`$MAKEFUN_OUTPUT_DIR/<id>/image.png`.
- `squeeze.mjs` — the codec: input decoder, layout choice, filters, PNG
writer. Node's built-in zlib is the only dependency.

## Verified on the practice set

Against the kit's own scorer and the house baseline run on the same
practice inputs: all 8 instances byte-exact, and a higher total score than
fixed-paeth 1.0.0 (per-instance numbers in the submission notes).
