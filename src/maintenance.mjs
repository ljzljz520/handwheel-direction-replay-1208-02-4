import { normalizeDirection, parseNumber } from './core.mjs';

export const MAINTENANCE_EVENT = Object.freeze({
  ZERO: 'zero',
  REPLACE: 'replace'
});

export const DEFAULT_MAINTENANCE_CONFIG = Object.freeze({
  cellsPerTurn: 72,
  thresholds: Object.freeze([72, 144, 288, 576]),
  flushMs: 20
});

const ZERO_ALIASES = new Set(['zero', 'reset', 'tare', 'clear', '归零', '置零', '清零', '校准']);
const REPLACE_ALIASES = new Set(['replace', 'replacement', 'newshaft', 'new_shaft', '换轴', '新轴', '换新轴']);

function readField(record, names) {
  for (const name of names) {
    const value = record[name];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function readString(record, names) {
  const value = readField(record, names);
  return value === undefined ? null : String(value);
}

function eventTypeOf(record) {
  const raw = readField(record, ['event', 'op', 'operation', '动作', '操作', '维护动作']);
  if (raw !== undefined) {
    const token = String(raw).trim().toLowerCase();
    if (ZERO_ALIASES.has(token)) return MAINTENANCE_EVENT.ZERO;
    if (REPLACE_ALIASES.has(token)) return MAINTENANCE_EVENT.REPLACE;
  }

  // `type` doubles as the direction field in the replay tapes, so it only
  // counts as an event when the value is an explicit maintenance keyword.
  const typeRaw = readField(record, ['type', 'kind', '类型']);
  if (typeRaw !== undefined) {
    const token = String(typeRaw).trim().toLowerCase();
    if (ZERO_ALIASES.has(token)) return MAINTENANCE_EVENT.ZERO;
    if (REPLACE_ALIASES.has(token)) return MAINTENANCE_EVENT.REPLACE;
  }
  return null;
}

function axisIdOf(record) {
  return readString(record, ['axis', 'axisId', 'axis_id', 'channel', 'axle', '轴', '通道']);
}

function thresholdKey(axisId, shaftId, index) {
  return `${axisId}\u0000${shaftId}\u0000${index}`;
}

/**
 * 轴承保养引擎。
 *
 * 里程按「走过的路程」累计：相邻两次计数的绝对差之和。正转半圈再反转半圈
 * （各 36 格，共 72 格）恰好累计一整圈；停转期间不产生位移，不累计。
 * 每累计满 cellsPerTurn 格即签发一张独立圈签。累计里程越过配置的里程线时
 * 生成一张可领取的保养票，同一轴、同一根物理轴、同一门槛至多一张。
 */
export function createMaintenanceEngine(options = {}) {
  const config = {
    cellsPerTurn: Number(options.cellsPerTurn ?? options.cells_per_turn ?? DEFAULT_MAINTENANCE_CONFIG.cellsPerTurn),
    thresholds: options.thresholds ?? DEFAULT_MAINTENANCE_CONFIG.thresholds,
    flushMs: Number(options.flushMs ?? options.flush_ms ?? DEFAULT_MAINTENANCE_CONFIG.flushMs)
  };
  if (!Number.isFinite(config.cellsPerTurn) || config.cellsPerTurn <= 0) {
    config.cellsPerTurn = DEFAULT_MAINTENANCE_CONFIG.cellsPerTurn;
  }
  const thresholds = [...config.thresholds]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  config.thresholds = Object.freeze([...new Set(thresholds)]);

  const axes = new Map();
  const tickets = [];
  const ticketIndex = new Map();
  const queue = [];
  let nowMs = Number(options.nowMs ?? 0) || 0;
  let ticketSeq = 0;

  function axisIdList() {
    return [...axes.keys()];
  }

  function createShaft(axis, { shaftId, startCount, index }) {
    const hasStart = Number.isFinite(startCount);
    return {
      id: shaftId,
      index,
      startCount: hasStart ? startCount : null,
      position: hasStart ? startCount : null,
      hasPosition: hasStart,
      lastDirection: null,
      lastMovePacketId: null,
      accumulated: 0,
      movement: 0,
      zeroedTotal: 0,
      turnCount: 0,
      thresholdCursor: 0,
      turnTokens: [],
      active: true,
      sealed: null,
      startedAtMs: nowMs,
      endedAtMs: null
    };
  }

  function ensureAxis(axisId) {
    let axis = axes.get(axisId);
    if (axis) return axis;
    const shaft = createShaft(axisId, { shaftId: `${axisId}#1`, startCount: null, index: 0 });
    axis = {
      id: axisId,
      shaftGeneration: 1,
      current: shaft,
      shafts: [shaft],
      totalMovement: 0,
      lastSeq: null,
      reversals: [],
      eventLog: []
    };
    axes.set(axisId, axis);
    return axis;
  }

  function makeTicket(axis, shaft, threshold, thresholdIndex, arrivalMs) {
    ticketSeq += 1;
    const ticket = {
      id: `T${ticketSeq}`,
      axis: axis.id,
      shaftId: shaft.id,
      threshold,
      thresholdIndex,
      atMileage: shaft.accumulated,
      atMovement: shaft.movement,
      turn: shaft.turnCount,
      arrivedAtMs: arrivalMs,
      publishedAtMs: arrivalMs,
      claimable: true,
      claimed: false,
      claimedAtMs: null
    };
    ticketIndex.set(thresholdKey(axis.id, shaft.id, thresholdIndex), ticket);
    tickets.push(ticket);
    return ticket;
  }

  function emitTurns(axis, shaft, arrivalMs) {
    const target = Math.floor(shaft.movement / config.cellsPerTurn + 1e-9);
    while (shaft.turnCount < target) {
      shaft.turnCount += 1;
      shaft.turnTokens.push({
        axis: axis.id,
        shaftId: shaft.id,
        turn: shaft.turnCount,
        atMovement: shaft.turnCount * config.cellsPerTurn,
        arrivedAtMs: arrivalMs
      });
    }
  }

  function evaluateThresholds(axis, shaft, arrivalMs, produced) {
    while (shaft.thresholdCursor < config.thresholds.length) {
      const index = shaft.thresholdCursor;
      const threshold = config.thresholds[index];
      if (shaft.accumulated < threshold) break;
      shaft.thresholdCursor = index + 1;
      if (ticketIndex.has(thresholdKey(axis.id, shaft.id, index))) continue;
      produced.push(makeTicket(axis, shaft, threshold, index, arrivalMs));
    }
  }

  function applyMovement(axis, shaft, record, dir, arrivalMs, produced) {
    const count = record.count;
    const delta = record.delta;

    if (dir === 'S') {
      // 停转：手轮未转动，既不累计里程，也不推进计数基准。
      if (!shaft.hasPosition && Number.isFinite(count)) {
        shaft.hasPosition = true;
        shaft.position = count;
        if (shaft.startCount == null) shaft.startCount = count;
      }
      return;
    }

    let moved = 0;
    if (Number.isFinite(count)) {
      if (!shaft.hasPosition) {
        shaft.hasPosition = true;
        shaft.position = count;
        if (shaft.startCount == null) shaft.startCount = count;
        return;
      }
      moved = Math.abs(count - shaft.position);
      shaft.position = count;
    } else if (Number.isFinite(delta)) {
      if (!shaft.hasPosition) {
        shaft.hasPosition = true;
        shaft.position = 0;
        if (shaft.startCount == null) shaft.startCount = 0;
      }
      moved = Math.abs(delta);
      shaft.position += delta;
    } else {
      return;
    }

    if (moved > 0) {
      shaft.movement += moved;
      shaft.accumulated += moved;
      axis.totalMovement += moved;
      emitTurns(axis, shaft, arrivalMs);
      evaluateThresholds(axis, shaft, arrivalMs, produced);
    }

    if (dir === 'F' || dir === 'R') {
      if (shaft.lastDirection && shaft.lastDirection !== dir) {
        axis.reversals.push({
          fromDir: shaft.lastDirection,
          toDir: dir,
          atCount: shaft.hasPosition ? shaft.position : null,
          atMovement: shaft.movement,
          crossedPacket: record.packetId != null
            && shaft.lastMovePacketId != null
            && record.packetId !== shaft.lastMovePacketId,
          fromPacket: shaft.lastMovePacketId,
          toPacket: record.packetId ?? null,
          arrivedAtMs: arrivalMs
        });
      }
      shaft.lastDirection = dir;
      if (record.packetId != null) shaft.lastMovePacketId = record.packetId;
    }
  }

  function applyZero(axis, shaft, record, arrivalMs) {
    const before = shaft.accumulated;
    shaft.zeroedTotal += before;
    shaft.accumulated = 0;
    // 归零后重新从最低里程线核对；已签发的门槛票按身份去重，不会重复领取。
    shaft.thresholdCursor = 0;
    axis.eventLog.push({
      type: MAINTENANCE_EVENT.ZERO,
      shaftId: shaft.id,
      before,
      after: 0,
      atMovement: shaft.movement,
      position: shaft.hasPosition ? shaft.position : null,
      arrivedAtMs: arrivalMs
    });
    return before;
  }

  function applyReplace(axis, record, arrivalMs) {
    const old = axis.current;
    const requestedStart = parseNumber(readField(record, [
      'startCount', 'start_count', 'startPoint', '起点', '起算点', '基准', 'baseline'
    ]));
    const requestedShaft = readString(record, ['newShaft', 'new_shaft', 'shaft', 'shaftId', '新轴', '新轴号']);
    const fallbackStart = old.hasPosition ? old.position : null;

    old.active = false;
    old.endedAtMs = arrivalMs;
    old.sealed = {
      accumulated: old.accumulated,
      movement: old.movement,
      zeroedTotal: old.zeroedTotal,
      turnCount: old.turnCount,
      endCount: old.hasPosition ? old.position : null,
      sealedAtMs: arrivalMs
    };

    const nextIndex = axis.shafts.length;
    const nextId = requestedShaft ?? `${axis.id}#${nextIndex + 1}`;
    const startCount = Number.isFinite(requestedStart) ? requestedStart : fallbackStart;
    const shaft = createShaft(axis, { shaftId: nextId, startCount, index: nextIndex });
    shaft.startedAtMs = arrivalMs;
    axis.shafts.push(shaft);
    axis.current = shaft;
    axis.shaftGeneration += 1;

    axis.eventLog.push({
      type: MAINTENANCE_EVENT.REPLACE,
      fromShaft: old.id,
      toShaft: shaft.id,
      oldAccumulated: old.accumulated,
      oldMovement: old.movement,
      startCount: shaft.startCount,
      atMovement: axis.totalMovement,
      arrivedAtMs: arrivalMs
    });

    return shaft;
  }

  function processRecord(raw, arrivalMs, produced) {
    if (!raw || typeof raw !== 'object') return;
    const axisId = axisIdOf(raw) ?? options.defaultAxis ?? 'A';
    const axis = ensureAxis(axisId);

    const seq = Number.isFinite(raw.seq) ? raw.seq : null;
    if (seq != null) {
      if (axis.lastSeq != null && seq <= axis.lastSeq) return;
      axis.lastSeq = seq;
    }

    const packetId = readString(raw, ['packet', 'packetId', 'packet_id', 'pack', '包', '分包']);
    const event = eventTypeOf(raw);

    if (event === MAINTENANCE_EVENT.ZERO) {
      applyZero(axis, axis.current, raw, arrivalMs);
      return;
    }
    if (event === MAINTENANCE_EVENT.REPLACE) {
      applyReplace(axis, raw, arrivalMs);
      return;
    }

    const dir = normalizeDirection(readField(raw, ['dir', 'direction', '方向', '状态']));
    const count = parseNumber(readField(raw, ['count', 'cnt', 'value', 'position', 'reading', '计数', '位置', '格数']));
    const delta = parseNumber(readField(raw, ['delta', 'increment', 'step', '增量']));

    const record = {
      count: Number.isFinite(count) ? count : null,
      delta: Number.isFinite(delta) ? delta : null,
      packetId
    };
    const shaft = axis.current;
    applyMovement(axis, shaft, record, dir, arrivalMs, produced);
  }

  function enqueue(record, arrivalMs) {
    queue.push({ record, arrivalMs: Number.isFinite(arrivalMs) ? arrivalMs : nowMs });
  }

  function enqueueMany(records, arrivalMs) {
    for (const record of records) enqueue(record, arrivalMs);
  }

  function flush(atMs = nowMs) {
    const flushTime = Math.max(nowMs, Number.isFinite(atMs) ? atMs : nowMs);
    nowMs = flushTime;
    const produced = [];
    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      processRecord(item.record, item.arrivalMs, produced);
    }
    queue.length = 0;
    for (const ticket of produced) {
      ticket.publishedAtMs = flushTime;
      ticket.latencyMs = Math.max(0, flushTime - ticket.arrivedAtMs);
    }
    return produced;
  }

  function ingest(record, ingestOptions = {}) {
    const arrivalMs = Number.isFinite(ingestOptions.arrivalMs) ? ingestOptions.arrivalMs : nowMs;
    enqueue(record, arrivalMs);
    return flush(Number.isFinite(ingestOptions.nowMs) ? ingestOptions.nowMs : nowMs);
  }

  function ingestMany(records, ingestOptions = {}) {
    for (const record of records) {
      enqueue(record, Number.isFinite(ingestOptions.arrivalMs) ? ingestOptions.arrivalMs : nowMs);
    }
    return flush(Number.isFinite(ingestOptions.nowMs) ? ingestOptions.nowMs : nowMs);
  }

  function advance(ms) {
    nowMs += Math.max(0, Number(ms) || 0);
    return nowMs;
  }

  function ticketList(filter = {}) {
    let list = tickets;
    if (filter.axis != null) list = list.filter((ticket) => ticket.axis === filter.axis);
    if (filter.shaftId != null) list = list.filter((ticket) => ticket.shaftId === filter.shaftId);
    if (filter.claimed != null) list = list.filter((ticket) => ticket.claimed === filter.claimed);
    if (filter.claimable != null) list = list.filter((ticket) => ticket.claimable === filter.claimable);
    return list;
  }

  function claim(ticketId) {
    const ticket = tickets.find((item) => item.id === ticketId);
    if (!ticket || ticket.claimed || !ticket.claimable) return null;
    ticket.claimed = true;
    ticket.claimedAtMs = nowMs;
    return ticket;
  }

  function claimByThreshold(axisId, threshold) {
    const index = config.thresholds.indexOf(Number(threshold));
    if (index < 0) return null;
    const axis = axes.get(axisId);
    if (!axis) return null;
    const key = thresholdKey(axisId, axis.current.id, index);
    const ticket = ticketIndex.get(key);
    if (!ticket || ticket.claimed) return null;
    return claim(ticket.id);
  }

  function snapshotShaft(shaft) {
    return {
      id: shaft.id,
      index: shaft.index,
      active: shaft.active,
      startCount: shaft.startCount,
      endCount: shaft.active
        ? (shaft.hasPosition ? shaft.position : null)
        : shaft.sealed?.endCount ?? null,
      position: shaft.hasPosition ? shaft.position : null,
      accumulated: shaft.active ? shaft.accumulated : shaft.sealed?.accumulated ?? 0,
      movement: shaft.movement,
      zeroedTotal: shaft.zeroedTotal,
      turnCount: shaft.turnCount,
      turnTokens: shaft.turnTokens.slice(),
      lastDirection: shaft.lastDirection,
      lastMovePacketId: shaft.lastMovePacketId,
      thresholdCursor: shaft.thresholdCursor,
      sealed: shaft.sealed ? { ...shaft.sealed } : null
    };
  }

  function snapshotAxis(axis) {
    const current = snapshotShaft(axis.current);
    return {
      id: axis.id,
      shaftGeneration: axis.shaftGeneration,
      currentShaftId: axis.current.id,
      totalMovement: axis.totalMovement,
      totalTurns: axis.shafts.reduce((sum, shaft) => sum + shaft.turnCount, 0),
      current,
      shafts: axis.shafts.map(snapshotShaft),
      reversals: axis.reversals.slice(),
      events: axis.eventLog.slice(),
      tickets: tickets.filter((ticket) => ticket.axis === axis.id)
    };
  }

  function reconcile(axisId) {
    const axis = axes.get(axisId);
    if (!axis) return null;
    const shafts = axis.shafts.map((shaft) => {
      const accumulated = shaft.active ? shaft.accumulated : shaft.sealed?.accumulated ?? 0;
      return {
        shaftId: shaft.id,
        active: shaft.active,
        startCount: shaft.startCount,
        endCount: shaft.active
          ? (shaft.hasPosition ? shaft.position : null)
          : shaft.sealed?.endCount ?? null,
        measuredMovement: shaft.movement,
        accumulated,
        sealedAccumulated: shaft.sealed?.accumulated ?? null,
        zeroedTotal: shaft.zeroedTotal,
        turnCount: shaft.turnCount,
        balanced: accumulated + shaft.zeroedTotal === shaft.movement
      };
    });
    const measuredMovement = shafts.reduce((sum, shaft) => sum + shaft.measuredMovement, 0);
    const accounted = shafts.reduce((sum, shaft) => sum + shaft.accumulated, 0);
    const zeroed = shafts.reduce((sum, shaft) => sum + shaft.zeroedTotal, 0);
    return {
      axis: axis.id,
      measuredMovement,
      accounted,
      zeroed,
      totalMovement: axis.totalMovement,
      balanced: measuredMovement === axis.totalMovement && accounted + zeroed === measuredMovement,
      shafts
    };
  }

  function latencyStats() {
    if (tickets.length === 0) {
      return { count: 0, p50: 0, p95: 0, max: 0 };
    }
    const samples = tickets.map((ticket) => ticket.latencyMs ?? 0).sort((a, b) => a - b);
    const at = (q) => samples[Math.min(samples.length - 1, Math.max(0, Math.ceil(q * samples.length) - 1))];
    return {
      count: samples.length,
      p50: at(0.5),
      p95: at(0.95),
      max: samples[samples.length - 1]
    };
  }

  return {
    config,
    ingest,
    ingestMany,
    enqueue,
    enqueueMany,
    flush,
    advance,
    tickets: ticketList,
    claim,
    claimByThreshold,
    axis: (axisId) => {
      const axis = axes.get(axisId);
      return axis ? snapshotAxis(axis) : null;
    },
    axisIds: axisIdList,
    snapshot: () => axisIdList().map((axisId) => snapshotAxis(axes.get(axisId))),
    reconcile: reconcile,
    reconcileAll: () => axisIdList().map((axisId) => reconcile(axisId)),
    latencyStats,
    pendingCount: () => queue.length,
    get nowMs() { return nowMs; },
    reset() {
      axes.clear();
      tickets.length = 0;
      ticketIndex.clear();
      queue.length = 0;
      ticketSeq = 0;
      nowMs = 0;
    }
  };
}
