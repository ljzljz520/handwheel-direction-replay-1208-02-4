import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_TAPE } from '../src/sample-tape.mjs';
import { parseTape } from '../src/core.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = resolve(root, 'data');
await mkdir(dataDir, { recursive: true });

const tapeFile = resolve(dataDir, 'handwheel-tape.txt');
const jsonFile = resolve(dataDir, 'handwheel-tape.json');

await writeFile(tapeFile, SAMPLE_TAPE.text, 'utf8');
await writeFile(jsonFile, `${JSON.stringify({
  meta: SAMPLE_TAPE.meta,
  records: SAMPLE_TAPE.records
}, null, 2)}\n`, 'utf8');

const model = parseTape(SAMPLE_TAPE);
const over = model.turnarounds.find((turn) => turn.overLimit);
console.log(`generated ${tapeFile}`);
console.log(`generated ${jsonFile}`);
console.log(`records=${model.stats.recordCount} turnarounds=${model.stats.turnaroundCount} stops=${model.stats.stopCount} overLimit=${model.stats.overLimitTurnaroundCount}`);
console.log(`special=#${over?.number} count=${over?.count} limit=${over?.limit} ${over?.fromDir}->${over?.toDir}`);
