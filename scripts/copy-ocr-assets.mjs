// Copy Tesseract worker, WASM core and English language data into public/ocr so OCR runs fully on-device and offline.
import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const out = join(process.cwd(), 'public', 'ocr');
mkdirSync(out, { recursive: true });
const tjs = dirname(require.resolve('tesseract.js/package.json'));
const core = dirname(require.resolve('tesseract.js-core/package.json'));
const eng = dirname(require.resolve('@tesseract.js-data/eng/package.json'));
cpSync(join(tjs, 'dist', 'worker.min.js'), join(out, 'worker.min.js'));
for (const f of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']) {
  cpSync(join(core, f), join(out, f));
}
const lang = join(eng, '4.0.0_best_int', 'eng.traineddata.gz');
if (!existsSync(lang)) throw new Error('eng.traineddata.gz not found');
cpSync(lang, join(out, 'eng.traineddata.gz'));
console.log('OCR assets copied to public/ocr');
