import { performance } from 'node:perf_hooks';
import { parseTape, buildPath, localTurnaroundCurve, curveSVG } from '../src/core.mjs';
import { SAMPLE_TAPE } from '../src/sample-tape.mjs';

function buildLoadText(itemCount) {
  const lines = [
    '# HWTAPE/BENCH',
    '# cells_per_turn=72',
    '# count_limit=1000000'
  ];
  let count = 0;
  let direction = 'F';
  for (let i = 0; i < itemCount; i += 1) {
    if (i % 256 === 0) direction = direction === 'F' ? 'R' : 'F';
    count += direction === 'F' ? 1 : -1;
    lines.push(`T=${String(i).padStart(7, '0')} D=${direction} C=${count}`);
  }
  return lines.join('\n') + '\n';
}

function measureParser() {
  const itemCount = Number(process.env.BENCH_ITEMS ?? 200_000);
  const text = buildLoadText(itemCount);
  const bytes = Buffer.byteLength(text, 'utf8');
  const results = [];

  for (let run = 0; run < 3; run += 1) {
    const started = performance.now();
    const model = parseTape(text);
    const elapsedMs = performance.now() - started;
    const throughput = itemCount / (elapsedMs / 1000);
    results.push({ run: run + 1, elapsedMs, throughput, records: model.stats.recordCount });
  }

  const best = results.reduce((a, b) => (a.throughput > b.throughput ? a : b));
  console.log('解析性能（单进程同步，单核）');
  console.log(`  数据量: ${itemCount.toLocaleString('en-US')} 项 / ${(bytes / 1024 / 1024).toFixed(2)} MiB`);
  for (const result of results) {
    console.log(`  run ${result.run}: ${result.elapsedMs.toFixed(2)} ms, ${(result.throughput / 10000).toFixed(2)} 万项/秒`);
  }
  console.log(`  最佳: ${(best.throughput / 10000).toFixed(2)} 万项/秒`);
  return { best, itemCount };
}

function measureSelection() {
  const model = parseTape(SAMPLE_TAPE);
  buildPath(model);
  let maxMs = 0;
  let totalMs = 0;

  for (const turn of model.turnarounds) {
    const started = performance.now();
    const curve = localTurnaroundCurve(model, turn, 56);
    const svg = curveSVG(curve);
    const elapsed = performance.now() - started;
    maxMs = Math.max(maxMs, elapsed);
    totalMs += elapsed;
    if (svg.length < 100) throw new Error('曲线 SVG 生成异常');
  }

  console.log('折返选择局部曲线（核心计算 + SVG 字符串）');
  console.log(`  折返数: ${model.turnarounds.length}`);
  console.log(`  平均: ${(totalMs / model.turnarounds.length).toFixed(3)} ms`);
  console.log(`  最大: ${maxMs.toFixed(3)} ms（验收上限 120 ms）`);
  return maxMs;
}

const parser = measureParser();
const selectionMaxMs = measureSelection();
const parserPass = parser.best.throughput >= 80_000;
const selectionPass = selectionMaxMs < 120;

console.log(`\n验收: 读取 ${parserPass ? 'PASS' : 'FAIL'}（>=8 万项/秒）；点选曲线 ${selectionPass ? 'PASS' : 'FAIL'}（<120 ms）`);
if (!parserPass || !selectionPass) process.exitCode = 1;
