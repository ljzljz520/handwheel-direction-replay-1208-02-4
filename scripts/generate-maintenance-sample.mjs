import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAINTENANCE_SAMPLE } from '../src/maintenance-sample.mjs';
import { parseMaintenanceText } from '../src/maintenance-tape.mjs';
import { createMaintenanceEngine } from '../src/maintenance.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = resolve(root, 'data');
await mkdir(dataDir, { recursive: true });

const tapeFile = resolve(dataDir, 'maintenance-axes.txt');
const jsonFile = resolve(dataDir, 'maintenance-axes.json');

await writeFile(tapeFile, MAINTENANCE_SAMPLE.text, 'utf8');
await writeFile(jsonFile, `${JSON.stringify({
  meta: MAINTENANCE_SAMPLE.meta,
  records: MAINTENANCE_SAMPLE.records
}, null, 2)}\n`, 'utf8');

const engine = createMaintenanceEngine({
  cellsPerTurn: MAINTENANCE_SAMPLE.meta.cellsPerTurn,
  thresholds: MAINTENANCE_SAMPLE.meta.thresholds
});
const records = parseMaintenanceText(MAINTENANCE_SAMPLE.text);
engine.ingestMany(records);

console.log(`generated ${tapeFile}`);
console.log(`generated ${jsonFile}`);
console.log(`records=${records.length} axes=${engine.axisIds().length}`);
for (const axisId of engine.axisIds()) {
  const axis = engine.axis(axisId);
  const recon = engine.reconcile(axisId);
  const cross = axis.reversals.filter((reversal) => reversal.crossedPacket).length;
  console.log(
    `axis ${axisId}: movement=${axis.totalMovement} turns=${axis.current.turnCount} `
    + `shafts=${axis.shafts.length} crossPacketReversals=${cross} tickets=${axis.tickets.length} `
    + `zeroed=${recon.zeroed} balanced=${recon.balanced}`
  );
}
