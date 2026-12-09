import { serializeMaintenanceRecords } from './maintenance-tape.mjs';

export const MAINTENANCE_SAMPLE_META = Object.freeze({
  name: '三轴保养回放：独立圈签、换向跨包、手动归零与换新轴',
  cellsPerTurn: 72,
  thresholds: Object.freeze([72, 144, 288, 576]),
  cellMoveMs: 34,
  axes: Object.freeze(['A', 'B', 'C'])
});

const RAW = [
  // p1：三轴同时上盘，各自首条记录确定起算点
  { axis: 'A', dir: 'F', count: 0, packetId: 'p1', note: 'A 起点' },
  { axis: 'B', dir: 'F', count: 0, packetId: 'p1', note: 'B 起点' },
  { axis: 'C', dir: 'F', count: 0, packetId: 'p1', note: 'C 起点' },
  { axis: 'A', dir: 'F', count: 60, packetId: 'p1' },
  { axis: 'B', dir: 'F', count: 20, packetId: 'p1' },
  { axis: 'B', dir: 'F', count: 40, packetId: 'p1' },
  { axis: 'C', dir: 'F', count: 90, packetId: 'p1' },

  // p2：A、C 在本包内换向，与上一包方向相反 —— 换向跨包
  { axis: 'A', dir: 'R', count: 30, packetId: 'p2', note: 'A 换向跨包 p1→p2' },
  { axis: 'B', dir: 'F', count: 80, packetId: 'p2' },
  { axis: 'B', dir: 'S', count: 80, durationMs: 1500, packetId: 'p2', note: 'B 停转，不累计' },
  { axis: 'C', dir: 'R', count: 60, packetId: 'p2', note: 'C 换向跨包 p1→p2' },
  { axis: 'A', dir: 'R', count: 10, packetId: 'p2' },

  // p3
  { axis: 'B', dir: 'F', count: 130, packetId: 'p3' },
  { axis: 'B', dir: 'F', count: 160, packetId: 'p3' },
  { axis: 'A', dir: 'F', count: 45, packetId: 'p3', note: 'A 换向跨包 p2→p3' },
  { axis: 'A', dir: 'F', count: 90, packetId: 'p3' },
  { axis: 'C', dir: 'F', count: 100, packetId: 'p3', note: 'C 换向跨包 p2→p3' },

  // p4：B 换向跨包 p3→p4
  { axis: 'A', dir: 'F', count: 145, packetId: 'p4' },
  { axis: 'B', dir: 'R', count: 120, packetId: 'p4', note: 'B 换向跨包 p3→p4' },
  { axis: 'C', dir: 'F', count: 130, packetId: 'p4' },

  // p5：检定人员手动归零（A），随后继续计数
  { axis: 'A', event: 'zero', packetId: 'p5', note: '检定人员手动归零' },
  { axis: 'A', dir: 'F', count: 153, packetId: 'p5' },
  { axis: 'B', dir: 'R', count: 80, packetId: 'p5' },
  { axis: 'C', dir: 'F', count: 200, packetId: 'p5' },

  // p6：换新轴（A，起算点 500），B、C 换向跨包
  { axis: 'A', event: 'replace', startCount: 500, shaft: 'A-S2', packetId: 'p6', note: '换新轴' },
  { axis: 'A', dir: 'F', count: 560, packetId: 'p6' },
  { axis: 'B', dir: 'F', count: 100, packetId: 'p6', note: 'B 换向跨包 p5→p6' },
  { axis: 'C', dir: 'R', count: 170, packetId: 'p6', note: 'C 换向跨包 p5→p6' }
];

function buildRecords() {
  const lastByAxis = new Map();
  let timeMs = 0;
  return RAW.map((raw, index) => {
    const record = { ...raw, seq: index + 1 };
    const previous = lastByAxis.get(raw.axis);
    if (previous && !raw.event && Number.isFinite(raw.count) && Number.isFinite(previous.count)) {
      timeMs += Math.abs(raw.count - previous.count) * MAINTENANCE_SAMPLE_META.cellMoveMs;
    }
    if (previous && previous.dir === 'S' && previous.durationMs) {
      timeMs += previous.durationMs;
    }
    record.time = timeMs;
    lastByAxis.set(raw.axis, { dir: raw.dir ?? null, count: raw.count, durationMs: raw.durationMs });
    return record;
  });
}

export const MAINTENANCE_RECORDS = buildRecords();

const HEADER = [
  '# HWTAPE/MAINT',
  `# name=${MAINTENANCE_SAMPLE_META.name}`,
  `# cells_per_turn=${MAINTENANCE_SAMPLE_META.cellsPerTurn}`,
  `# thresholds=${MAINTENANCE_SAMPLE_META.thresholds.join(',')}`,
  '# 字段: X=轴 Q=序号 D=方向 C=计数 M=停转毫秒 EV=维护动作 SH=新轴 SC=起算点 P=分包 T=毫秒 N=备注'
];

export const MAINTENANCE_TEXT = serializeMaintenanceRecords(MAINTENANCE_RECORDS, HEADER);

export const MAINTENANCE_SAMPLE = Object.freeze({
  meta: MAINTENANCE_SAMPLE_META,
  name: MAINTENANCE_SAMPLE_META.name,
  text: MAINTENANCE_TEXT,
  records: MAINTENANCE_RECORDS
});
