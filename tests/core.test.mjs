import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  parseTape,
  createStreamParser,
  buildPath,
  localTurnaroundCurve,
  curveSVG,
  cellIndex
} from '../src/core.mjs';
import { SAMPLE_TAPE, SAMPLE_TEXT } from '../src/sample-tape.mjs';

function fragmentText(text, chunkSize) {
  const parser = createStreamParser();
  for (let offset = 0; offset < text.length; offset += chunkSize) {
    parser.push(text.slice(offset, offset + chunkSize));
  }
  return parser.end();
}

function compactRecords(model) {
  return model.records.map((record) => [record.dir, record.count, record.durationMs]);
}

test('配套记录带具有精确的 64 次折返、2 段停转和唯一越限立即反转', () => {
  const model = parseTape(SAMPLE_TAPE);

  assert.equal(model.stats.recordCount, 68);
  assert.equal(model.turnarounds.length, 64);
  assert.equal(model.stops.length, 2);
  assert.equal(model.stats.overLimitTurnaroundCount, 1);

  const special = model.turnarounds.find((turn) => turn.overLimit);
  assert.ok(special);
  assert.equal(special.number, 41);
  assert.equal(special.count, 150);
  assert.equal(special.limit, 144);
  assert.equal(special.crossAmount, 6);
  assert.equal(special.fromDir, 'F');
  assert.equal(special.toDir, 'R');

  for (const turn of model.turnarounds) {
    assert.notEqual(turn.fromDir, turn.toDir);
    assert.ok(['F', 'R'].includes(turn.fromDir));
    assert.ok(['F', 'R'].includes(turn.toDir));
  }

  assert.deepEqual(model.stops.map((stop) => stop.durationMs), [1400, 900]);
  assert.ok(model.stops.every((stop) => model.records[stop.recordIndex].dir === 'S'));
});

test('内置对象和原始文本解析得到相同的方向与计数序列', () => {
  const fromObject = parseTape(SAMPLE_TAPE);
  const fromText = parseTape(SAMPLE_TEXT);

  assert.equal(fromText.config.cellsPerTurn, 72);
  assert.equal(fromText.config.countLimit, 144);
  assert.equal(fromText.turnarounds.length, 64);
  assert.equal(fromText.stops.length, 2);
  assert.deepEqual(compactRecords(fromText), compactRecords(fromObject));
});

test('记录被拆在任意字段内部或按单字符分片时仍完整还原', () => {
  const expected = compactRecords(parseTape(SAMPLE_TEXT));
  const expectedStats = {
    records: 68,
    turns: 64,
    stops: 2,
    over: 1
  };

  for (const chunkSize of [1, 2, 3, 5, 7, 13, 31, 64, 256]) {
    const fragmented = fragmentText(SAMPLE_TEXT, chunkSize);
    assert.equal(fragmented.stats.recordCount, expectedStats.records, `chunk=${chunkSize} records`);
    assert.equal(fragmented.turnarounds.length, expectedStats.turns, `chunk=${chunkSize} turns`);
    assert.equal(fragmented.stops.length, expectedStats.stops, `chunk=${chunkSize} stops`);
    assert.equal(fragmented.stats.overLimitTurnaroundCount, expectedStats.over, `chunk=${chunkSize} over`);
    assert.deepEqual(compactRecords(fragmented), expected, `chunk=${chunkSize} sequence`);
  }

  const bytes = new TextEncoder().encode(SAMPLE_TEXT);
  for (const byteChunkSize of [1, 2, 3, 8, 64]) {
    const parser = createStreamParser();
    for (let offset = 0; offset < bytes.length; offset += byteChunkSize) {
      parser.push(bytes.slice(offset, offset + byteChunkSize));
    }
    const fragmentedBytes = parser.end();
    assert.equal(fragmentedBytes.stats.recordCount, expectedStats.records, `byteChunk=${byteChunkSize} records`);
    assert.equal(fragmentedBytes.turnarounds.length, expectedStats.turns, `byteChunk=${byteChunkSize} turns`);
    assert.equal(fragmentedBytes.stops.length, expectedStats.stops, `byteChunk=${byteChunkSize} stops`);
    assert.deepEqual(compactRecords(fragmentedBytes), expected, `byteChunk=${byteChunkSize} sequence`);
  }
});

test('一次送入数十项的 CSV、JSON 和宽松字段格式均可解析', () => {
  const csvRows = ['time,direction,count,duration'];
  for (let i = 0; i < 42; i += 1) {
    const dir = i % 3 === 0 ? 'F' : i % 3 === 1 ? 'R' : 'S';
    csvRows.push(`${i * 100},${dir},${i},${dir === 'S' ? 350 : ''}`);
  }
  const csv = parseTape(csvRows.join('\n'));
  assert.equal(csv.records.length, 42);
  assert.equal(csv.records[0].dir, 'F');
  assert.equal(csv.records[2].dir, 'S');
  assert.equal(csv.records[2].durationMs, 350);

  const json = parseTape([
    { dir: '正转', count: 12 },
    { direction: '反转', count: 5 },
    { type: '停转', count: 5, durationMs: 800 }
  ]);
  assert.deepEqual(json.records.map((r) => [r.dir, r.count]), [['F', 12], ['R', 5], ['S', 5]]);
  assert.equal(json.stops[0].durationMs, 800);

  const loose = parseTape([
    'T=10 D=F C=0012 N=起点',
    '00:00:01.20 R:0005',
    '正转 9',
    'F 20'
  ].join('\n'));
  assert.deepEqual(loose.records.map((r) => [r.dir, r.count]), [
    ['F', 12], ['R', 5], ['F', 9], ['F', 20]
  ]);

  const numericCsv = Array.from({ length: 40 }, (_, index) => `${index},F,${index}`).join('\n');
  const numericModel = parseTape(numericCsv);
  assert.equal(numericModel.records.length, 40);
  assert.deepEqual([numericModel.records[0].dir, numericModel.records[0].count], ['F', 0]);
  assert.deepEqual([numericModel.records[1].dir, numericModel.records[1].count], ['F', 1]);
  assert.deepEqual([numericModel.records[39].dir, numericModel.records[39].count], ['F', 39]);
  assert.equal(buildPath(numericModel).frames.filter((frame) => frame.kind === 'stop').length, 0);
});

test('回放路径逐格方向与机械盘格位一致，越限点后第一格立即反转', () => {
  const model = parseTape(SAMPLE_TAPE);
  const path = buildPath(model);

  assert.equal(path.frames[0].count, 0);
  const stopFrames = path.frames.filter((frame) => frame.kind === 'stop');
  assert.equal(stopFrames.length, 2);

  for (const frame of path.frames) {
    if (frame.kind !== 'cell') continue;
    assert.equal(frame.cell, cellIndex(frame.count, model.config));
    if (frame.dir === 'F') assert.ok(frame.count >= 0);
  }

  const specialId = model.turnarounds.find((turn) => turn.number === 41).id;
  const pivotIndex = path.turnFrameIndex.get(specialId);
  assert.equal(path.frames[pivotIndex].count, 150);
  assert.equal(path.frames[pivotIndex].dir, 'F');
  assert.equal(path.frames[pivotIndex + 1].count, 149);
  assert.equal(path.frames[pivotIndex + 1].dir, 'R');

  const firstTurnId = model.turnarounds[0].id;
  const firstPivot = path.turnFrameIndex.get(firstTurnId);
  assert.equal(path.frames[firstPivot].count, model.turnarounds[0].count);
  assert.equal(path.frames[firstPivot + 1].dir, model.turnarounds[0].toDir);
});

test('任一折返的局部曲线都包含折返点和两侧逐格点，且生成 SVG 不超时', () => {
  const model = parseTape(SAMPLE_TAPE);
  let maxCurveMs = 0;

  for (const turn of model.turnarounds) {
    const started = performance.now();
    const curve = localTurnaroundCurve(model, turn, 56);
    const svg = curveSVG(curve);
    maxCurveMs = Math.max(maxCurveMs, performance.now() - started);

    const pivot = curve.points.find((point) => point.x === 0);
    assert.ok(pivot);
    assert.equal(pivot.y, turn.count);
    const nextCell = curve.points.find((point) => point.x === 1);
    assert.ok(nextCell);
    const outgoingSign = turn.toDir === 'F' ? 1 : -1;
    assert.equal(nextCell.y, turn.count + outgoingSign);
    assert.match(svg, /<svg class="curve-svg"/);
  }

  assert.ok(maxCurveMs < 120, `最大局部曲线生成耗时 ${maxCurveMs.toFixed(2)}ms`);
});

test('8 万项级记录解析吞吐达到单核读取要求', () => {
  const itemCount = 80_000;
  const lines = ['# HWTAPE/LOAD', '# cells_per_turn=72', '# count_limit=1000000'];
  let count = 0;
  let direction = 'F';
  for (let i = 0; i < itemCount; i += 1) {
    if (i % 256 === 0) direction = direction === 'F' ? 'R' : 'F';
    count += direction === 'F' ? 1 : -1;
    lines.push(`T=${i} D=${direction} C=${count}`);
  }
  const text = lines.join('\n');

  const started = performance.now();
  const model = parseTape(text);
  const elapsedMs = performance.now() - started;
  const throughput = itemCount / (elapsedMs / 1000);

  assert.equal(model.stats.recordCount, itemCount);
  assert.ok(throughput >= 80_000, `吞吐 ${throughput.toFixed(0)} 项/秒低于 80000`);
});
