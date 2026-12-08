export const SAMPLE_META = Object.freeze({
  name: '配套记录带：64次折返与2段实际停转',
  cellsPerTurn: 72,
  countLimit: 144,
  turnarounds: 64,
  stops: 2,
  overLimitTurnaround: 41,
  seed: 20261208,
  cellMoveMs: 34
});

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildPositions() {
  const random = mulberry32(SAMPLE_META.seed);
  const positions = [0];

  for (let pair = 1; pair <= 32; pair += 1) {
    const forwardLeg = pair * 2 - 1;
    const start = positions[forwardLeg - 1];

    let forwardLength;
    if (forwardLeg === SAMPLE_META.overLimitTurnaround) {
      forwardLength = 150 - start;
    } else {
      forwardLength = 12 + Math.floor(random() * 17);
      forwardLength = Math.max(8, Math.min(forwardLength, 132 - start));
    }
    const peak = start + forwardLength;
    positions[forwardLeg] = peak;

    const reverseLeg = pair * 2;
    let reverseLength = 10 + Math.floor(random() * 19);
    if (forwardLeg === SAMPLE_META.overLimitTurnaround) reverseLength = 24;
    reverseLength = Math.max(4, Math.min(reverseLength, peak - 4));
    positions[reverseLeg] = peak - reverseLength;
  }

  const finalLength = 8 + Math.floor(random() * 14);
  positions[65] = Math.min(132, positions[64] + finalLength);
  return positions;
}

const STOP_LEGS = [
  { leg: 12, id: 'stop-1', durationMs: 1400, note: '实际停转-第1段' },
  { leg: 53, id: 'stop-2', durationMs: 900, note: '实际停转-第2段' }
];

function buildEvents() {
  const positions = buildPositions();
  const stopAfterKey = new Map();
  for (const stop of STOP_LEGS) {
    stopAfterKey.set(stop.leg - 1, stop);
  }

  const events = [];

  for (let key = 0; key <= 65; key += 1) {
    const count = positions[key];
    let dir;
    let note;

    if (key === 0) {
      dir = 'F';
      note = '起点-正向上盘';
    } else if (key <= 64) {
      dir = key % 2 === 0 ? 'F' : 'R';
      const over = key === SAMPLE_META.overLimitTurnaround;
      note = over
        ? `第${key}次折返-越过上限${SAMPLE_META.countLimit}后立刻反转`
        : `第${key}次折返`;
    } else {
      dir = 'F';
      note = '终点-记录结束';
    }

    events.push({ dir, count, note });

    const stop = stopAfterKey.get(key);
    if (stop) {
      const leg = stop.leg;
      const startCount = positions[leg - 1];
      const endCount = positions[leg];
      const stopCount = startCount + Math.round((endCount - startCount) / 2);
      events.push({
        dir: 'S',
        count: stopCount,
        durationMs: stop.durationMs,
        stopId: stop.id,
        note: stop.note
      });
    }
  }

  let timeMs = 0;
  events[0].timeMs = 0;
  for (let i = 1; i < events.length; i += 1) {
    const previous = events[i - 1];
    const current = events[i];
    const movementMs = Math.abs(current.count - previous.count) * SAMPLE_META.cellMoveMs;
    const dwellMs = previous.dir === 'S' ? previous.durationMs ?? 0 : 0;
    timeMs += movementMs + dwellMs;
    current.timeMs = timeMs;
  }

  return events;
}

function toRecord(event, index) {
  return {
    seq: index + 1,
    time: event.timeMs,
    dir: event.dir,
    count: event.count,
    durationMs: event.durationMs ?? null,
    note: event.note ?? '',
    stopId: event.stopId ?? null
  };
}

function serializeText(records) {
  const header = [
    '# HWTAPE/1',
    `# name=${SAMPLE_META.name}`,
    `# cells_per_turn=${SAMPLE_META.cellsPerTurn}`,
    `# count_limit=${SAMPLE_META.countLimit}`,
    `# turnarounds=${SAMPLE_META.turnarounds}`,
    `# stops=${SAMPLE_META.stops}`,
    `# over_limit_turnaround=${SAMPLE_META.overLimitTurnaround}`,
    '# 字段: T=毫秒 D=方向(F正/R反/S停) C=累计格数 M=停转毫秒 N=备注'
  ];

  const lines = records.map((record) => {
    const parts = [
      `T=${record.time}`,
      `D=${record.dir}`,
      `C=${record.count}`
    ];
    if (record.dir === 'S') parts.push(`M=${record.durationMs}`);
    if (record.note) parts.push(`N=${record.note}`);
    return parts.join(' ');
  });

  return `${[...header, ...lines].join('\n')}\n`;
}

const events = buildEvents();
export const SAMPLE_RECORDS = events.map(toRecord);
export const SAMPLE_TEXT = serializeText(SAMPLE_RECORDS);
export const SAMPLE_TAPE = Object.freeze({
  meta: SAMPLE_META,
  name: SAMPLE_META.name,
  text: SAMPLE_TEXT,
  records: SAMPLE_RECORDS
});
