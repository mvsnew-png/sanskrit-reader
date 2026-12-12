#!/usr/bin/env node
// Measure OCR accuracy: compare OCR output with a known-correct reference text.
//
// Usage:
//   node tools/cer.mjs reference.txt ocr-output.txt            (one pair)
//   node tools/cer.mjs --dir test-pages/                         (every NAME.ref.txt + NAME.ocr.txt pair)
// Options:
//   --keep-spaces        count spacing differences as errors (default: ignore spaces)
//   --ignore-punct       ignore dandas and punctuation
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { characterErrorRate } from '../app/lib.js';

const args = process.argv.slice(2);
const opts = { ignoreSpaces: !args.includes('--keep-spaces'), ignorePunctuation: args.includes('--ignore-punct') };
const files = args.filter((a) => !a.startsWith('--'));
const pct = (x) => `${(x * 100).toFixed(2)}%`;

let pairs = [];
const dirIdx = args.indexOf('--dir');
if (dirIdx !== -1) {
  const dir = args[dirIdx + 1];
  pairs = readdirSync(dir).filter((f) => f.endsWith('.ref.txt')).map((f) => {
    const name = f.slice(0, -'.ref.txt'.length);
    return [name, join(dir, f), join(dir, `${name}.ocr.txt`)];
  });
} else if (files.length === 2) {
  pairs = [['page', files[0], files[1]]];
} else {
  console.error('Usage: node tools/cer.mjs reference.txt ocr.txt  |  node tools/cer.mjs --dir folder/');
  process.exit(2);
}

let totalErrors = 0;
let totalLength = 0;
for (const [name, refPath, ocrPath] of pairs) {
  let ocr;
  try { ocr = readFileSync(ocrPath, 'utf8'); } catch { console.log(`${name}: missing ${ocrPath}`); continue; }
  const r = characterErrorRate(readFileSync(refPath, 'utf8'), ocr, opts);
  totalErrors += r.errors;
  totalLength += r.length;
  console.log(`${name}: ${pct(r.cer)} letter error (${r.errors} edits in ${r.length} letters)`);
}
if (pairs.length > 1) {
  const overall = totalLength ? totalErrors / totalLength : 0;
  console.log(`\nOverall: ${pct(overall)} letter error over ${pairs.length} pages (target: under 2%)`);
}
