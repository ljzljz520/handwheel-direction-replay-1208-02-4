import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createMaintenanceEngine } from '../src/maintenance.mjs';
import {
  createMaintenanceParser,
  parseMaintenanceLine,
  parseMaintenanceText,
  serializeMaintenanceRecords
} from '../src/maintenance-tape.mjs';
import { MAINTENANCE_SAMPLE, MAINTENANCE_TEXT } from '../src/maintenance-sample.mjs';

function streamRecords(text, chunkSize) {
  const parser = createMaintenanceParser();
  for (let offset = 0; offset < text.length; offset += chunkSize) {
    parser.push(text.slice(offset, offset + chunkSize));
  }
  return parser.end();
}

function shortRecords(axis, dirs, startCount = 0, extra = {}) {
  const records = [];
  let count = startCount;
  for (const dir of dirs) {
    count += dir === 'F' ? 1 : dir === 'R' ? -1 : 0;
    records.push({ axis, dir, count, ...extra });
  }
  return records;
}

test('正转半圈再反转半圈累计一整圈，停转期间不累计', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72 });
  const forward = shortRecords('A', Array(36).fill('F'));
  const stop = shortRecords('A', ['S'], forward.at(-1).count, { durationMs: 5000 });
  const reverse = shortRecords('A', Array(36).fill('R'), forward.at(-1).count);

  engine.ingestMany([...forward, ...stop, ...reverse]);
  const axis = engine.axis('A');

  // 首条记录只确定起算点，因此该段位移为 35 + 36 = 71；下方补一条显式起点后为整 72。
  assert.equal(axis.totalMovement, 71);
  assert.equal(axis.current.accumulated, 71);

  const stopThenReverse = createMaintenanceEngine({ cellsPerTurn: 72 });
  stopThenReverse.ingestMany([
    { axis: 'A', dir: 'F', count: 0 },
    ...shortRecords('A', Array(36).fill('F')),
    { axis: 'A', dir: 'S', count: 36, durationMs: 5000 },
    ...shortRecords('A', Array(36).fill('R'), 36)
  ]);
  const exact = stopThenReverse.axis('A');
  assert.equal(exact.totalMovement, 72, '正转半圈 36 + 反转半圈 36 = 一整圈');
  assert.equal(exact.current.accumulated, 72);
  assert.equal(exact.current.turnCount, 1);
  assert.equal(exact.current.turnTokens.length, 1);
  assert.equal(exact.current.turnTokens[0].atMovement, 72);
  assert.equal(exact.reversals.length, 1);
  assert.equal(exact.reversals[0].fromDir, 'F');
  assert.equal(exact.reversals[0].toDir, 'R');
  assert.equal(stopThenReverse.reconcile('A').balanced, true);
});

test('停转单独出现在最前时不推进里程，也不污染计数基准', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72 });
  engine.ingestMany([
    { axis: 'A', dir: 'S', count: 5, durationMs: 2000 },
    { axis: 'A', dir: 'F', count: 15 },
    { axis: 'A', dir: 'S', count: 15, durationMs: 1500 },
    { axis: 'A', dir: 'R', count: 10 }
  ]);
  const axis = engine.axis('A');
  assert.equal(axis.current.startCount, 5, '首条停转记录建立起算点');
  assert.equal(axis.current.endCount, 10);
  assert.equal(axis.totalMovement, 15, '计入 5→15 与 15→10 的 10 + 5');
  assert.equal(axis.current.accumulated, 15);
  assert.equal(engine.reconcile('A').balanced, true);
});

test('手轮换向跨包时仍按真实位移累计并记录跨包换向', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72 });
  engine.ingestMany([
    { axis: 'A', dir: 'F', count: 0 },
    { axis: 'A', dir: 'F', count: 40, packetId: 'pkt-1' },
    { axis: 'A', dir: 'R', count: 30, packetId: 'pkt-2' },
    { axis: 'A', dir: 'R', count: 10, packetId: 'pkt-2' }
  ]);
  const axis = engine.axis('A');
  assert.equal(axis.totalMovement, 40 + 10 + 20);
  assert.equal(axis.reversals.length, 1);
  assert.equal(axis.reversals[0].crossedPacket, true);
  assert.equal(axis.reversals[0].fromPacket, 'pkt-1');
  assert.equal(axis.reversals[0].toPacket, 'pkt-2');
  assert.equal(axis.current.lastMovePacketId, 'pkt-2');
});

test('手动归零后里程从零起算，旧数值可从归零前快照核回', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72, 144] });
  engine.ingestMany(shortRecords('A', Array(100).fill('F')));
  const beforeZero = engine.axis('A').current.accumulated;
  assert.equal(beforeZero, 99);

  engine.ingest({ axis: 'A', event: 'zero' }, { arrivalMs: 10 });
  engine.ingest({ axis: 'A', dir: 'F', count: 50 }, { arrivalMs: 11 });

  const after = engine.axis('A');
  assert.equal(after.current.accumulated, 50);
  assert.equal(after.current.zeroedTotal, 99);
  assert.equal(after.totalMovement, 149);
  assert.equal(after.current.position, 50);
  assert.equal(after.current.startCount, 1);

  const reconciliation = engine.reconcile('A');
  assert.equal(reconciliation.balanced, true, '累计 + 已归零 === 实际位移');
  assert.equal(reconciliation.accounted, 50);
  assert.equal(reconciliation.zeroed, 99);
  const event = after.events[0];
  assert.deepEqual([event.type, event.before, event.after], ['zero', 99, 0]);
});

test('换新轴后旧轴累计值封存，新轴从各自起算点独立核对', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72, 144] });
  engine.ingestMany(shortRecords('A', Array(80).fill('F'))); // 0..80 → 位移 79
  engine.ingest({ axis: 'A', event: 'replace', startCount: 500, shaft: 'A-S2' }, { arrivalMs: 5 });
  engine.ingest({ axis: 'A', dir: 'F', count: 540 }, { arrivalMs: 6 });

  const axis = engine.axis('A');
  assert.equal(axis.shaftGeneration, 2);
  assert.equal(axis.shafts.length, 2);

  const [oldShaft, newShaft] = axis.shafts;
  assert.equal(oldShaft.id, 'A#1');
  assert.equal(oldShaft.sealed.accumulated, 79);
  assert.equal(oldShaft.endCount, 80);
  assert.equal(oldShaft.active, false);

  assert.equal(newShaft.id, 'A-S2');
  assert.equal(newShaft.active, true);
  assert.equal(newShaft.startCount, 500, '新轴起算点由换轴记录给出');
  assert.equal(newShaft.accumulated, 40);
  assert.equal(newShaft.turnCount, 0);

  const reconciliation = engine.reconcile('A');
  assert.equal(reconciliation.balanced, true);
  const sealed = reconciliation.shafts.find((shaft) => shaft.shaftId === oldShaft.id);
  assert.equal(sealed.sealedAccumulated, 79);
  const fresh = reconciliation.shafts.find((shaft) => shaft.shaftId === 'A-S2');
  assert.equal(fresh.accumulated, 40);
});

test('一根轴同一门槛只可领取一张，换轴重生新门槛身份', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72] });
  engine.ingestMany(shortRecords('A', Array(90).fill('F')));
  const tickets = engine.tickets({ axis: 'A' });
  assert.equal(tickets.length, 1);
  const ticket = tickets[0];
  assert.equal(ticket.threshold, 72);
  assert.equal(ticket.claimable, true);

  const claimed = engine.claim(ticket.id);
  assert.ok(claimed);
  assert.equal(engine.claim(ticket.id), null, '已领取不可重复领取');
  assert.equal(engine.claimByThreshold('A', 72), null);

  engine.ingestMany(shortRecords('A', Array(90).fill('F'), 89));
  assert.equal(engine.tickets({ axis: 'A' }).length, 1, '同一门槛不重复出票');

  engine.ingest({ axis: 'A', event: 'replace', startCount: 0 }, { arrivalMs: 3 });
  engine.ingestMany(shortRecords('A', Array(90).fill('F'), 0));
  const secondBatch = engine.tickets({ axis: 'A' });
  assert.equal(secondBatch.length, 2, '换新轴获得新的门槛身份');
  assert.notEqual(secondBatch[1].shaftId, ticket.shaftId);
});

test('三根轴同时回放，各自独立出签与出票', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72, 144] });
  const axes = ['A', 'B', 'C'];
  const records = [];
  for (let step = 1; step <= 160; step += 1) {
    for (const axis of axes) {
      records.push({
        axis,
        dir: 'F',
        count: step + (axis === 'B' ? 3 : axis === 'C' ? 7 : 0),
        packetId: `pkt-${Math.floor(step / 64)}`
      });
    }
  }
  engine.ingestMany(records);

  for (const axis of axes) {
    const state = engine.axis(axis);
    assert.equal(state.current.turnCount, 2);
    assert.deepEqual(state.current.turnTokens.map((token) => token.turn), [1, 2], `轴 ${axis} 独立圈签`);
    assert.ok(engine.tickets({ axis }).length >= 1);
  }

  const allTickets = engine.tickets();
  assert.equal(new Set(allTickets.map((ticket) => ticket.axis)).size, 3);
  assert.equal(engine.reconcileAll().every((item) => item.balanced), true);
});

test('同一段回放中同时出现跨包换向、手动归零与换新轴', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72, 144] });
  const input = [
    { axis: 'A', dir: 'F', count: 50, packetId: 'pkt-1' },
    { axis: 'B', dir: 'F', count: 10, packetId: 'pkt-1' },
    { axis: 'C', dir: 'F', count: 20, packetId: 'pkt-1' },
    { axis: 'A', dir: 'R', count: 20, packetId: 'pkt-2' },
    { axis: 'B', dir: 'F', count: 60, packetId: 'pkt-2' },
    { axis: 'C', dir: 'F', count: 100, packetId: 'pkt-2' },
    { axis: 'A', event: 'zero', packetId: 'pkt-2' },
    { axis: 'A', dir: 'F', count: 10, packetId: 'pkt-3' },
    { axis: 'B', event: 'replace', startCount: 0, shaft: 'B-2', packetId: 'pkt-3' },
    { axis: 'B', dir: 'F', count: 80, packetId: 'pkt-3' },
    { axis: 'C', dir: 'F', count: 180, packetId: 'pkt-3' }
  ];
  engine.ingestMany(input, { nowMs: 100 });

  const a = engine.axis('A');
  assert.equal(a.totalMovement, 30 + 10, 'A: 50→20 位移 30，归零后 20→10 位移 10');
  assert.equal(a.reversals.length, 1);
  assert.equal(a.reversals[0].crossedPacket, true);
  assert.equal(a.current.zeroedTotal, 30);
  assert.equal(a.current.accumulated, 10);
  assert.equal(engine.reconcile('A').balanced, true);

  const b = engine.axis('B');
  assert.equal(b.totalMovement, 50 + 80);
  assert.equal(b.shaftGeneration, 2);
  assert.equal(b.shafts[0].sealed.accumulated, 50);
  assert.equal(b.shafts[1].startCount, 0);
  assert.equal(b.shafts[1].accumulated, 80);
  assert.equal(engine.reconcile('B').balanced, true);

  const c = engine.axis('C');
  assert.equal(c.totalMovement, 80 + 80);
  assert.equal(c.current.turnCount, 2);
  assert.equal(c.current.turnTokens.at(-1).atMovement, 144);
  assert.equal(engine.reconcile('C').balanced, true);

  for (const axis of ['A', 'B', 'C']) {
    const tickets = engine.tickets({ axis });
    const keys = new Set(tickets.map((ticket) => `${ticket.shaftId}:${ticket.threshold}`));
    assert.equal(keys.size, tickets.length, `轴 ${axis} 门槛键唯一`);
  }
});

test('贴门槛记录在下一包合并后仍只出一次票', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72] });
  engine.ingestMany(shortRecords('A', Array(72).fill('F')), { nowMs: 0 }); // 位移 71
  assert.equal(engine.tickets({ axis: 'A' }).length, 0);
  engine.ingest({ axis: 'A', dir: 'F', count: 73 }, { nowMs: 1 }); // 位移 72 → 出票
  assert.equal(engine.tickets({ axis: 'A' }).length, 1);
  engine.ingest({ axis: 'A', dir: 'F', count: 73 }, { nowMs: 2 });
  assert.equal(engine.tickets({ axis: 'A' }).length, 1);
  assert.equal(engine.tickets({ axis: 'A' })[0].atMileage, 72);
});

test('短记录解析：键值、位置和 JSON 均落到同一引擎字段', () => {
  const records = parseMaintenanceText([
    '# HWTAPE/MAINT',
    'A F 10',
    'X=A D=R C=4',
    'A zero T=30',
    'A replace SC=0 SH=A-2',
    '{"axis":"B","dir":"F","count":90,"packet":"p-1"}'
  ].join('\n'));

  assert.equal(records.length, 5);
  assert.deepEqual([records[0].axis, records[0].dir, records[0].count], ['A', 'F', 10]);
  assert.deepEqual([records[1].axis, records[1].dir, records[1].count], ['A', 'R', 4]);
  assert.equal(records[2].event, 'zero');
  assert.equal(records[2].time, 30);
  assert.equal(records[3].event, 'replace');
  assert.equal(records[3].startCount, 0);
  assert.equal(records[3].shaft, 'A-2');
  assert.deepEqual([records[4].axis, records[4].dir, records[4].count], ['B', 'F', 90]);
  assert.equal(records[4].packetId, 'p-1');

  const engine = createMaintenanceEngine({ cellsPerTurn: 72 });
  engine.ingestMany(records);
  // A：首条 10 确立起点，10→4 位移 6，归零后换轴；旧轴封存 6 格归零量。
  assert.equal(engine.axis('A').shafts[0].zeroedTotal, 6);
  assert.equal(engine.axis('A').currentShaftId, 'A-2');
  assert.equal(engine.axis('A').shaftGeneration, 2);
  assert.equal(engine.axis('B').current.accumulated, 0, '新轴首条记录确立起算点');
});

test('流式分包：记录已被拆到包边界时仍逐条还原', () => {
  const text = serializeMaintenanceRecords([
    { axis: 'A', dir: 'F', count: 10, seq: 1, packetId: 'p1' },
    { axis: 'A', dir: 'R', count: 4, seq: 2, packetId: 'p1' },
    { axis: 'B', dir: 'F', count: 20, seq: 3, packetId: 'p2' }
  ]);

  for (const split of [1, 2, 3, 5, 9]) {
    const parser = createMaintenanceParser();
    for (let offset = 0; offset < text.length; offset += split) {
      parser.push(text.slice(offset, offset + split));
    }
    const records = parser.end();
    assert.equal(records.length, 3, `split=${split}`);
    assert.deepEqual(records.map((record) => [record.axis, record.dir, record.count]), [
      ['A', 'F', 10], ['A', 'R', 4], ['B', 'F', 20]
    ]);
  }

  const single = parseMaintenanceLine('C R 35 P=p9');
  assert.deepEqual([single.axis, single.dir, single.count, single.packetId], ['C', 'R', 35, 'p9']);
});

test('90 万条/分钟规模：门槛到可领票的 P95 延迟不高于 150 ms', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72, 144, 288, 576] });
  const axes = ['A', 'B', 'C'];
  const totalRecords = 900_000;
  const recordsPerMinute = 900_000;
  const arrivalIntervalMs = 60_000 / recordsPerMinute; // 约 0.0667 ms/条
  const flushCadenceMs = 20;
  const flushEvery = Math.round(flushCadenceMs / arrivalIntervalMs); // 每 20ms 一批
  const counts = new Map(axes.map((axis) => [axis, 0]));

  const started = performance.now();
  let simulatedMs = 0;
  for (let index = 0; index < totalRecords; index += 1) {
    const axis = axes[index % axes.length];
    const next = counts.get(axis) + 1;
    counts.set(axis, next);
    simulatedMs += arrivalIntervalMs;
    engine.enqueue({ axis, dir: 'F', count: next, packetId: `pkt-${Math.floor(index / flushEvery)}` }, simulatedMs);
    if ((index + 1) % flushEvery === 0) engine.flush(simulatedMs);
  }
  // 跨包反向一条，制造一次跨包换向。
  simulatedMs += arrivalIntervalMs;
  const axisA = counts.get('A');
  engine.enqueue({ axis: 'A', dir: 'R', count: axisA - 4, packetId: 'pkt-final' }, simulatedMs);
  engine.flush(simulatedMs += arrivalIntervalMs);
  const elapsedMs = performance.now() - started;

  const stats = engine.latencyStats();
  const allTickets = engine.tickets();
  assert.ok(allTickets.length >= 12, `应出多张门槛票，实际 ${allTickets.length}`);
  assert.ok(stats.p95 <= 150, `P95=${stats.p95.toFixed(2)} ms 超出 150 ms`);
  assert.ok(stats.max <= 150, `最大 ${stats.max.toFixed(2)} ms 超出 150 ms`);

  for (const axis of axes) {
    const tickets = engine.tickets({ axis });
    const keys = new Set(tickets.map((ticket) => `${ticket.shaftId}:${ticket.threshold}`));
    assert.equal(keys.size, tickets.length, `轴 ${axis} 同门槛不得重复出票`);
    assert.equal(engine.reconcile(axis).balanced, true, `轴 ${axis} 账目平衡`);
    assert.ok(engine.axis(axis).current.turnTokens.length > 0);
  }

  assert.ok(engine.axis('A').reversals.some((reversal) => reversal.crossedPacket), '跨包换向被记录');

  const recordsPerMinuteActual = totalRecords / (elapsedMs / 1000) * 60;
  assert.ok(recordsPerMinuteActual >= recordsPerMinute, `实测 ${Math.round(recordsPerMinuteActual)} 条/分钟不达标`);
});

test('三轴回放记录可分包还原，且旧轴累计值与新轴起算点各自核回', () => {
  const expected = parseMaintenanceText(MAINTENANCE_TEXT);
  for (const chunkSize of [1, 2, 3, 7, 11, 29, 64, 256]) {
    const streamed = streamRecords(MAINTENANCE_TEXT, chunkSize);
    assert.equal(streamed.length, expected.length, `chunk=${chunkSize}`);
    assert.deepEqual(
      streamed.map((record) => [record.axis, record.dir ?? record.event, record.count ?? record.startCount]),
      expected.map((record) => [record.axis, record.dir ?? record.event, record.count ?? record.startCount]),
      `chunk=${chunkSize}`
    );
  }

  const engine = createMaintenanceEngine({
    cellsPerTurn: MAINTENANCE_SAMPLE.meta.cellsPerTurn,
    thresholds: MAINTENANCE_SAMPLE.meta.thresholds
  });
  engine.ingestMany(parseMaintenanceText(MAINTENANCE_TEXT));

  const reconciliations = engine.reconcileAll();
  assert.equal(reconciliations.length, 3);
  assert.equal(reconciliations.every((item) => item.balanced), true, '三轴账目平衡');

  const a = engine.axis('A');
  assert.equal(a.shaftGeneration, 2, 'A 出现过换新轴');
  assert.equal(a.currentShaftId, 'A-S2');
  const oldA = a.shafts[0];
  const newA = a.shafts[1];
  assert.equal(oldA.sealed.accumulated, 8, '旧轴封存累计值');
  assert.equal(oldA.zeroedTotal, 245, '旧轴归零量');
  assert.equal(oldA.sealed.movement, 253, '旧轴 8 + 245 = 253 可与实际位移核回');
  assert.equal(newA.startCount, 500, '新轴起算点');
  assert.equal(newA.accumulated, 60, '新轴 500→560 的累计');
  const zeroEvent = a.events.find((event) => event.type === 'zero');
  assert.ok(zeroEvent, 'A 出现过手动归零');
  assert.equal(zeroEvent.before, 245);
  assert.equal(zeroEvent.after, 0);

  const b = engine.axis('B');
  assert.equal(b.shaftGeneration, 1);
  assert.equal(b.current.turnCount, 3, 'B 实际位移 260 格 = 3 整圈余 44');
  assert.equal(b.current.turnTokens.length, 3);

  const c = engine.axis('C');
  assert.equal(c.current.turnCount, 4, 'C 实际位移 290 格 = 4 整圈余 2');
  assert.equal(c.current.turnTokens.length, 4);

  for (const axisId of ['A', 'B', 'C']) {
    const state = engine.axis(axisId);
    const crossPacket = state.reversals.filter((reversal) => reversal.crossedPacket);
    assert.ok(crossPacket.length >= 1, `轴 ${axisId} 存在换向跨包`);
    const tickets = engine.tickets({ axis: axisId });
    const keys = new Set(tickets.map((ticket) => `${ticket.shaftId}:${ticket.threshold}`));
    assert.equal(keys.size, tickets.length, `轴 ${axisId} 门槛票唯一`);
  }
});

test('手动归零不改动已完成的圈签与已签发门槛票，只重设登记里程', () => {
  const engine = createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72, 144] });
  for (let count = 1; count <= 100; count += 1) engine.ingest({ axis: 'A', dir: 'F', count });
  const beforeTurns = engine.axis('A').current.turnCount;
  const beforeTickets = engine.tickets({ axis: 'A' }).map((ticket) => ticket.threshold);
  assert.equal(beforeTurns, 1);
  assert.deepEqual(beforeTickets, [72]);

  engine.ingest({ axis: 'A', event: 'zero' });
  assert.equal(engine.axis('A').current.turnCount, beforeTurns, '归零不抹去已走过的整圈');
  assert.equal(engine.axis('A').current.accumulated, 0);
  assert.equal(engine.axis('A').current.zeroedTotal, 99);
  assert.equal(engine.tickets({ axis: 'A' }).length, 1, '归零不重复出票');

  for (let count = 101; count <= 180; count += 1) engine.ingest({ axis: 'A', dir: 'F', count });
  assert.equal(engine.axis('A').current.turnCount, 2);
  assert.deepEqual(
    engine.axis('A').current.turnTokens.map((token) => token.turn),
    [1, 2],
    '第二圈由累计实际位移触发'
  );
  assert.equal(engine.tickets({ axis: 'A' }).length, 1, '72 门槛在归零后仍只一张');
  assert.equal(engine.reconcile('A').balanced, true);
});
