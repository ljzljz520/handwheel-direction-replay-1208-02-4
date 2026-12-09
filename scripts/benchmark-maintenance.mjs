import { performance } from 'node:perf_hooks';
import { createMaintenanceEngine } from '../src/maintenance.mjs';

function runScenario(totalRecords, axesCount, flushCadenceMs) {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72, 144, 288, 576] });
  const axes = Array.from({ length: axesCount }, (_, index) => `AX${index + 1}`);
  const arrivalIntervalMs = 60_000 / totalRecords;
  const counts = new Map(axes.map((axis) => [axis, 0]));
  const flushEvery = Math.max(1, Math.round(flushCadenceMs / arrivalIntervalMs));

  const started = performance.now();
  let simulatedMs = 0;
  for (let index = 0; index < totalRecords; index += 1) {
    const axis = axes[index % axes.length];
    const next = counts.get(axis) + 1;
    counts.set(axis, next);
    simulatedMs += arrivalIntervalMs;
    engine.enqueue(
      { axis, dir: 'F', count: next, packetId: `pkt-${Math.floor(index / flushEvery)}` },
      simulatedMs
    );
    if ((index + 1) % flushEvery === 0) engine.flush(simulatedMs);
  }
  engine.flush(simulatedMs);
  const elapsedMs = performance.now() - started;
  return { engine, elapsedMs };
}

function main() {
  const totalRecords = Number(process.env.BENCH_MAINT_ITEMS ?? 900_000);
  const axesCount = Number(process.env.BENCH_MAINT_AXES ?? 3);
  const flushCadenceMs = Number(process.env.BENCH_MAINT_FLUSH_MS ?? 20);

  const { engine, elapsedMs } = runScenario(totalRecords, axesCount, flushCadenceMs);
  const stats = engine.latencyStats();
  const tickets = engine.tickets();
  const ratePerMinute = totalRecords / (elapsedMs / 1000) * 60;
  const uniqueKeys = new Set(tickets.map((ticket) => `${ticket.axis}:${ticket.shaftId}:${ticket.threshold}`));

  console.log('保养引擎吞吐与门槛延迟（单进程同步，单核）');
  console.log(`  记录: ${totalRecords.toLocaleString('en-US')} 条 / ${axesCount} 轴 · 每 ${flushCadenceMs} ms 结算`);
  console.log(`  耗用: ${elapsedMs.toFixed(2)} ms → ${Math.round(ratePerMinute).toLocaleString('en-US')} 条/分钟`);
  console.log(`  门槛票: ${tickets.length} 张 · 唯一键 ${uniqueKeys.size}（同轴同门槛至多一张）`);
  console.log(`  门槛到可领票延迟: P50 ${stats.p50.toFixed(2)} ms · P95 ${stats.p95.toFixed(2)} ms · 最大 ${stats.max.toFixed(2)} ms`);

  const throughputPass = ratePerMinute >= 900_000;
  const latencyPass = stats.p95 <= 150;
  const uniquenessPass = uniqueKeys.size === tickets.length;
  console.log(`\n验收: 吞吐 ${throughputPass ? 'PASS' : 'FAIL'}（>=90 万条/分钟）；P95 ${latencyPass ? 'PASS' : 'FAIL'}（<=150 ms）；票唯一 ${uniquenessPass ? 'PASS' : 'FAIL'}`);
  if (!throughputPass || !latencyPass || !uniquenessPass) process.exitCode = 1;
}

main();
