export const DIRECTIONS = Object.freeze({
  F: { code: 'F', label: '正转', short: '正', sign: 1 },
  R: { code: 'R', label: '反转', short: '反', sign: -1 },
  S: { code: 'S', label: '停转', short: '停', sign: 0 }
});

export const DEFAULT_CONFIG = Object.freeze({
  cellsPerTurn: 72,
  countLimit: null,
  cellDegrees: 360 / 72
});

const DIRECTION_ALIASES = new Map([
  ['f', 'F'], ['forward', 'F'], ['forwards', 'F'], ['fw', 'F'],
  ['plus', 'F'], ['+', 'F'], ['1', 'F'],
  ['正', 'F'], ['正转', 'F'], ['前进', 'F'], ['顺时针', 'F'], ['正向', 'F'],

  ['r', 'R'], ['reverse', 'R'], ['reversing', 'R'], ['rev', 'R'],
  ['back', 'R'], ['backward', 'R'], ['-', 'R'], ['-1', 'R'],
  ['反', 'R'], ['反转', 'R'], ['后退', 'R'], ['逆时针', 'R'], ['反向', 'R'],

  ['s', 'S'], ['stop', 'S'], ['stopped', 'S'], ['hold', 'S'], ['halt', 'S'],
  ['0', 'S'], ['停', 'S'], ['停转', 'S'], ['停止', 'S'], ['静止', 'S']
]);

const FIELD_ALIASES = new Map([
  ['time', 'time'], ['t', 'time'], ['timestamp', 'time'], ['ts', 'time'],
  ['时间', 'time'], ['时刻', 'time'],

  ['dir', 'dir'], ['d', 'dir'], ['direction', 'dir'], ['directioncode', 'dir'],
  ['type', 'dir'], ['state', 'dir'], ['status', 'dir'], ['方向', 'dir'], ['状态', 'dir'],

  ['count', 'count'], ['cnt', 'count'], ['c', 'count'], ['value', 'count'],
  ['position', 'count'], ['pos', 'count'], ['reading', 'count'], ['读数', 'count'],
  ['计数', 'count'], ['位置', 'count'], ['格数', 'count'],

  ['duration', 'duration'], ['dur', 'duration'], ['durationms', 'duration'],
  ['duration_ms', 'duration'], ['ms', 'duration'], ['m', 'duration'],
  ['时长', 'duration'], ['持续', 'duration'], ['持续时间', 'duration'],

  ['note', 'note'], ['n', 'note'], ['label', 'note'], ['remark', 'note'], ['remarks', 'note'],
  ['memo', 'note'], ['备注', 'note'], ['说明', 'note'], ['注释', 'note']
]);

export function normalizeDirection(value) {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value > 0) return 'F';
    if (value < 0) return 'R';
    return 'S';
  }
  const token = String(value).trim().replace(/^[([{<]+|[)\\]}>]+$/g, '');
  const direct = DIRECTION_ALIASES.get(token.toLowerCase());
  if (direct) return direct;
  const compact = token.replace(/[\s.,:;，。：；]/g, '').toLowerCase();
  return DIRECTION_ALIASES.get(compact) ?? null;
}

function matchDirectionToken(token) {
  if (token == null) return null;
  const cleaned = String(token).trim().replace(/^[.,:;，。：；]+|[.,:;，。：；]+$/g, '');
  return normalizeDirection(cleaned);
}

function findDirectionInTokens(tokens) {
  for (let i = 0; i < tokens.length; i += 1) {
    const raw = String(tokens[i] ?? '').trim();
    const numericToken = /^[-+]?\d+(?:\.\d+)?$/.test(raw);
    if (!numericToken) {
      const direction = matchDirectionToken(raw);
      if (direction) return { dir: direction, index: i };
    }
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const direction = matchDirectionToken(tokens[i]);
    if (direction) return { dir: direction, index: i };
  }

  return null;
}

export function parseNumber(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value).replace(/[,_\s]/g, '');
  const match = text.match(/[-+]?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

export function parseTimeMs(value) {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = String(value).trim();
  const numeric = Number(text);
  if (Number.isFinite(numeric)) return numeric;
  const clock = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/);
  if (clock) {
    const [, h, m, s = '0', ms = '0'] = clock;
    return Number(h) * 3_600_000 + Number(m) * 60_000 + Number(s) * 1000 + Number(ms.padEnd(3, '0'));
  }
  const epoch = Date.parse(text);
  return Number.isFinite(epoch) ? epoch : null;
}

function canonicalFieldKey(key) {
  if (key == null) return null;
  const normalized = String(key).trim().toLowerCase().replace(/[\s-]+/g, '_');
  return FIELD_ALIASES.get(normalized) ?? FIELD_ALIASES.get(String(key).trim());
}

function pickField(raw, names) {
  for (const name of names) {
    if (raw[name] !== undefined && raw[name] !== null && raw[name] !== '') return raw[name];
  }
  return null;
}

export function normalizeRecord(raw) {
  if (typeof raw === 'string') return parseLooseRecord(raw);
  if (!raw || typeof raw !== 'object') return null;

  const dir = normalizeDirection(
    pickField(raw, ['dir', 'direction', 'directionCode', 'type', 'state', 'status', '方向', '状态'])
  );
  const countRaw = pickField(raw, ['count', 'cnt', 'c', 'value', 'position', 'pos', 'reading', '计数', '位置', '格数']);
  const deltaRaw = pickField(raw, ['delta', 'deltaCount', 'increment', 'step', '增量']);
  const durationRaw = pickField(raw, ['duration', 'dur', 'durationMs', 'duration_ms', 'ms', '时长', '持续时间']);
  const timeRaw = pickField(raw, ['time', 't', 'timestamp', 'ts', '时间', '时刻']);
  const note = pickField(raw, ['note', 'label', 'remark', 'remarks', 'memo', '备注', '说明', '注释']) ?? '';

  const count = parseNumber(countRaw);
  const delta = parseNumber(deltaRaw);
  const durationMs = parseNumber(durationRaw);

  return {
    seq: Number.isInteger(raw.seq) ? raw.seq : null,
    line: Number.isInteger(raw.line) ? raw.line : null,
    time: timeRaw == null ? null : String(timeRaw),
    timeMs: parseTimeMs(timeRaw),
    dir,
    count: Number.isFinite(count) ? count : null,
    delta: Number.isFinite(delta) ? delta : null,
    durationMs: Number.isFinite(durationMs) ? durationMs : null,
    note: String(note),
    raw: typeof raw.raw === 'string' ? raw.raw : ''
  };
}

function splitCsvLine(text, delimiter) {
  const fields = [];
  let current = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (ch === delimiter && !quoted) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function splitDelimitedLine(line) {
  if (line.includes('\t')) return splitCsvLine(line, '\t');
  if (line.includes(',')) return splitCsvLine(line, ',');
  if (line.includes(';') && /[A-Za-z0-9一-鿿]\s*;\s*[A-Za-z0-9一-鿿]/.test(line)) {
    return splitCsvLine(line, ';');
  }
  return [line];
}

function isTimeToken(token) {
  return typeof token === 'string' && /^\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(token.trim());
}

function parseLooseRecord(line) {
  const compactLine = line.replace(
    /(^|[\s,;])(F|R|S|f|r|s|正转|反转|停转)\s*[:：=]\s*([-+]?\d+(?:\.\d+)?)/g,
    (match, prefix, direction, count) => `${prefix} D=${normalizeDirection(direction)} C=${count}`
  );

  const keyed = {};
  const keyPattern = /([A-Za-z_][A-Za-z0-9_]*|[一-鿿]+)\s*[=:：]\s*(?:"([^"]*)"|'([^']*)'|(\S+))/g;
  const rest = compactLine.replace(keyPattern, (match, key, doubleQuoted, singleQuoted, bare) => {
    const field = canonicalFieldKey(key);
    if (field) keyed[field] = doubleQuoted ?? singleQuoted ?? bare ?? '';
    return ' ';
  });

  const tokens = rest.trim().split(/\s+/).filter(Boolean);
  let dir = keyed.dir ? normalizeDirection(keyed.dir) : null;
  let dirTokenIndex = -1;

  if (!dir) {
    const hit = findDirectionInTokens(tokens);
    if (hit) {
      dir = hit.dir;
      dirTokenIndex = hit.index;
    }
  }

  let time = keyed.time ?? null;
  if (!time) {
    const timeToken = tokens.find(isTimeToken);
    if (timeToken) time = timeToken;
  }

  let count = keyed.count != null ? parseNumber(keyed.count) : null;
  let durationMs = keyed.duration != null ? parseNumber(keyed.duration) : null;

  if (count == null) {
    const numericCandidates = tokens
      .map((token, index) => ({ token, index, value: parseNumber(token) }))
      .filter((item) => Number.isFinite(item.value)
        && !isTimeToken(item.token)
        && item.index !== dirTokenIndex);

    let chosen = null;
    if (dirTokenIndex >= 0) {
      chosen = numericCandidates.find((item) => item.index > dirTokenIndex)
        ?? numericCandidates.reduce((best, item) => (
          best == null || Math.abs(item.index - dirTokenIndex) < Math.abs(best.index - dirTokenIndex)
            ? item : best
        ), null);
    } else {
      chosen = numericCandidates[0] ?? null;
    }
    if (chosen) count = chosen.value;
  }

  if (durationMs == null) {
    const durationKey = /(?:duration|dur|ms|时长|持续)/i.test(line);
    if (durationKey) {
      const durationCandidate = tokens
        .map((token) => parseNumber(token))
        .find((value) => Number.isFinite(value) && value > 0);
      if (durationCandidate != null) durationMs = durationCandidate;
    }
  }

  const assigned = new Set();
  if (dirTokenIndex >= 0) assigned.add(dirTokenIndex);
  const noteTokens = tokens.filter((token, index) => {
    if (assigned.has(index)) return false;
    if (isTimeToken(token)) return false;
    if (parseNumber(token) != null && count != null && parseNumber(token) === count) return false;
    return true;
  });

  return normalizeRecord({
    time,
    dir,
    count,
    durationMs,
    note: keyed.note ?? noteTokens.join(' '),
    raw: line
  });
}

function looksLikeHeader(fields) {
  const mapped = fields.map((field) => canonicalFieldKey(field));
  return mapped.includes('dir') || mapped.includes('count');
}

function headerFromFields(fields) {
  return fields.map((field) => canonicalFieldKey(field));
}

function recordFromDelimitedFields(fields, header) {
  if (header && header.some((key) => key === 'dir' || key === 'count')) {
    const raw = {};
    fields.forEach((value, index) => {
      const key = header[index];
      if (key) raw[key] = value;
    });
    return normalizeRecord(raw);
  }

  if (fields.length === 1) return parseLooseRecord(fields[0]);

  const directionHit = findDirectionInTokens(fields);
  let dir = directionHit?.dir ?? null;
  let dirIndex = directionHit?.index ?? -1;

  const numeric = fields
    .map((value, index) => ({ value, index, number: parseNumber(value) }))
    .filter((item) => Number.isFinite(item.number)
      && !isTimeToken(item.value)
      && item.index !== dirIndex);

  let count = null;
  let countIndex = -1;
  if (dirIndex >= 0) {
    const after = numeric.find((item) => item.index > dirIndex);
    const nearest = after ?? numeric.reduce((best, item) => (
      best == null || Math.abs(item.index - dirIndex) < Math.abs(best.index - dirIndex)
        ? item : best
    ), null);
    if (nearest) {
      count = nearest.number;
      countIndex = nearest.index;
    }
  } else if (numeric.length > 0) {
    const timeLikeFirst = isTimeToken(fields[0]) || (fields.length >= 3 && /^\d+(?:\.\d+)?$/.test(fields[0]));
    const chosen = timeLikeFirst ? numeric[1] ?? numeric[0] : numeric[0];
    count = chosen?.number ?? null;
    countIndex = chosen?.index ?? -1;
  }

  let time = null;
  if (isTimeToken(fields[0])) time = fields[0];
  else if (dirIndex === 1 && /^\d+(?:\.\d+)?$/.test(fields[0])) time = fields[0];
  else if (header?.[0] === 'time') time = fields[0];

  let durationMs = null;
  const afterCount = numeric.find((item) => item.index > countIndex && item.index !== countIndex);
  if (countIndex >= 0 && fields.length > countIndex + 1) {
    const next = fields[countIndex + 1];
    const nextNumber = parseNumber(next);
    if (Number.isFinite(nextNumber) && countIndex + 1 === fields.length - 1 && /^\d+(?:\.\d+)?$/.test(next)) {
      durationMs = nextNumber;
    }
  }
  void afterCount;

  const used = new Set([dirIndex, countIndex].filter((index) => index >= 0));
  if (time != null) used.add(0);
  const note = fields.filter((_, index) => !used.has(index)).join(' ').trim();

  return normalizeRecord({ time, dir, count, durationMs, note, raw: fields.join(',') });
}

function applyMetadataLine(line, metadata) {
  const body = line.replace(/^\s*(?:#|\/\/|;)\s?/, '');
  const match = body.match(/^\s*([A-Za-z_][A-Za-z0-9_]*|[一-鿿]+)\s*[=:：]\s*(.*?)\s*$/);
  if (!match) return false;

  const key = match[1].toLowerCase();
  const rawValue = match[2].replace(/^["']|["']$/g, '');
  const number = parseNumber(rawValue);

  if (['cells_per_turn', 'cells', 'cell_count', 'divisions', 'grids', '格数', '每转格数'].includes(key)) {
    if (Number.isFinite(number)) metadata.config.cellsPerTurn = number;
    return true;
  }
  if (['cell_degrees', 'angle_per_cell', '每格角度'].includes(key)) {
    if (Number.isFinite(number)) metadata.config.cellsPerTurn = 360 / number;
    return true;
  }
  if (['count_limit', 'limit', 'max_count', 'maxcount', 'upper_limit', '计数上限', '上限'].includes(key)) {
    if (Number.isFinite(number)) metadata.config.countLimit = number;
    return true;
  }
  if (['name', 'title', 'tape', 'record_tape', '名称', '记录带'].includes(key)) {
    metadata.name = rawValue;
    return true;
  }
  return false;
}

function isCommentLine(line) {
  return /^\s*(?:#|\/\/|;)/.test(line);
}

function ingestObject(state, object, options) {
  if (Array.isArray(object)) {
    object.forEach((item) => ingestObject(state, item, options));
    return;
  }
  if (!object || typeof object !== 'object') return;

  if (Array.isArray(object.records) || Array.isArray(object.items) || Array.isArray(object.data)) {
    const list = object.records ?? object.items ?? object.data;
    if (object.meta && typeof object.meta === 'object') {
      Object.assign(state.metadata.config, object.meta.config ?? {});
      for (const [key, value] of Object.entries(object.meta)) {
        if (['cellsPerTurn', 'countLimit', 'cellDegrees'].includes(key)) state.metadata.config[key] = value;
        if (key === 'name') state.metadata.name = value;
      }
    }
    list.forEach((item) => ingestObject(state, item, options));
    return;
  }

  const record = normalizeRecord(object);
  if (record) {
    record.seq = state.records.length + 1;
    state.records.push(record);
  }
}

function consumeTextLine(state, line) {
  const trimmed = line.trim();
  if (!trimmed) return;

  if (isCommentLine(trimmed)) {
    applyMetadataLine(trimmed, state.metadata);
    return;
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      ingestObject(state, JSON.parse(trimmed));
      return;
    } catch {
      state.warnings.push(`第 ${state.lineNumber} 行 JSON 无法解析，已按文本记录处理`);
    }
  }

  const fields = splitDelimitedLine(trimmed);
  if (fields.length > 1 && looksLikeHeader(fields)) {
    state.header = headerFromFields(fields);
    return;
  }

  let record;
  if (fields.length === 1) {
    record = parseLooseRecord(trimmed);
  } else {
    record = recordFromDelimitedFields(fields, state.header);
  }

  if (record && (record.count != null || record.delta != null || record.dir === 'S')) {
    record.seq = state.records.length + 1;
    record.line = state.lineNumber;
    if (!record.raw) record.raw = trimmed;
    state.records.push(record);
  } else {
    state.warnings.push(`第 ${state.lineNumber} 行缺少方向或计数，已跳过：${trimmed.slice(0, 80)}`);
  }
}

export function createStreamParser(options = {}) {
  const state = {
    buffer: '',
    fullText: '',
    records: [],
    warnings: [],
    metadata: { name: null, config: {} },
    header: null,
    lineNumber: 0
  };
  const lineEnding = /\r\n|\n|\r/;
  const textDecoder = new TextDecoder();

  return {
    state,
    push(chunk) {
      if (chunk == null) return;
      const text = typeof chunk === 'string'
        ? chunk
        : textDecoder.decode(chunk, { stream: true });
      state.fullText += text;
      state.buffer += text;

      let match;
      while ((match = lineEnding.exec(state.buffer)) !== null) {
        const line = state.buffer.slice(0, match.index);
        state.buffer = state.buffer.slice(match.index + match[0].length);
        state.lineNumber += 1;
        consumeTextLine(state, line);
        lineEnding.lastIndex = 0;
      }
    },
    end() {
      const decoderTail = textDecoder.decode();
      if (decoderTail) {
        state.fullText += decoderTail;
        state.buffer += decoderTail;
      }

      if (state.buffer.trim()) {
        state.lineNumber += 1;
        consumeTextLine(state, state.buffer);
        state.buffer = '';
      }

      if (state.records.length === 0) {
        const text = state.fullText.trim();
        if (text.startsWith('{') || text.startsWith('[')) {
          try {
            return parseTape(JSON.parse(text), options);
          } catch (error) {
            state.warnings.push(`完整 JSON 解析失败：${error.message}`);
          }
        }
      }
      return finalizeState(state, options);
    }
  };
}

function resolveRecords(records) {
  let runningCount = 0;
  return records.map((record) => {
    const next = { ...record };
    if (Number.isFinite(next.count)) {
      runningCount = next.count;
    } else if (Number.isFinite(next.delta)) {
      runningCount += next.delta;
      next.count = runningCount;
    } else {
      next.count = runningCount;
    }
    return next;
  });
}

function buildSegments(records) {
  const segments = [];
  for (let i = 0; i < records.length - 1; i += 1) {
    const from = records[i];
    const to = records[i + 1];
    const delta = to.count - from.count;
    const kind = delta === 0 ? 'hold' : 'move';
    let dir;
    if (delta > 0) dir = 'F';
    else if (delta < 0) dir = 'R';
    else if (to.dir === 'S' || from.dir === 'S') dir = 'S';
    else dir = to.dir ?? from.dir ?? 'S';

    segments.push({
      id: i,
      index: i,
      fromRecordIndex: i,
      toRecordIndex: i + 1,
      fromCount: from.count,
      toCount: to.count,
      delta,
      distance: Math.abs(delta),
      dir,
      kind
    });
  }
  return segments;
}

function buildTurnarounds(records, segments, config) {
  const turnarounds = [];
  for (let i = 1; i < records.length - 1; i += 1) {
    const incoming = segments[i - 1];
    const outgoing = segments[i];
    if (!incoming || !outgoing) continue;
    if (incoming.kind !== 'move' || outgoing.kind !== 'move') continue;
    if (incoming.dir === 'S' || outgoing.dir === 'S') continue;
    if (incoming.dir === outgoing.dir) continue;

    const record = records[i];
    const countLimit = Number.isFinite(config.countLimit) ? config.countLimit : null;
    const overLimit = countLimit != null && record.count > countLimit;

    turnarounds.push({
      id: turnarounds.length,
      number: turnarounds.length + 1,
      recordIndex: i,
      seq: record.seq ?? i + 1,
      count: record.count,
      timeMs: record.timeMs,
      time: record.time,
      fromDir: incoming.dir,
      toDir: outgoing.dir,
      incomingSegmentId: incoming.id,
      outgoingSegmentId: outgoing.id,
      overLimit,
      limit: countLimit,
      crossAmount: overLimit ? record.count - countLimit : 0
    });
  }
  return turnarounds;
}

export function finalizeState(state, options = {}) {
  const config = {
    ...DEFAULT_CONFIG,
    ...state.metadata.config,
    ...(options.config ?? {})
  };
  config.cellsPerTurn = Number(config.cellsPerTurn) || DEFAULT_CONFIG.cellsPerTurn;
  config.countLimit = config.countLimit == null || config.countLimit === ''
    ? null
    : Number(config.countLimit);
  if (!Number.isFinite(config.countLimit)) config.countLimit = null;
  config.cellDegrees = 360 / config.cellsPerTurn;

  const records = resolveRecords(state.records);
  const warnings = [...state.warnings];

  for (const record of records) {
    if (!Number.isInteger(record.count)) {
      warnings.push(`第 ${record.seq ?? '?'} 条计数不是整数，机械格按连续角度处理：${record.count}`);
    }
  }

  for (let i = 0; i < records.length; i += 1) {
    if (records[i].dir) continue;
    const previous = i > 0 ? records[i - 1] : null;
    const next = i + 1 < records.length ? records[i + 1] : null;
    if (previous && records[i].count !== previous.count) {
      records[i].dir = records[i].count > previous.count ? 'F' : 'R';
    } else if (next && records[i].count !== next.count) {
      records[i].dir = records[i].count > next.count ? 'F' : 'R';
    } else {
      records[i].dir = 'S';
    }
  }

  const segments = buildSegments(records);
  const stops = records
    .map((record, recordIndex) => ({ record, recordIndex }))
    .filter(({ record }) => record.dir === 'S')
    .map(({ record, recordIndex }, id) => ({
      id,
      recordIndex,
      seq: record.seq ?? recordIndex + 1,
      count: record.count,
      durationMs: record.durationMs,
      timeMs: record.timeMs,
      time: record.time,
      note: record.note
    }));

  const turnarounds = buildTurnarounds(records, segments, config);
  for (const turn of turnarounds) {
    if (turn.overLimit) {
      warnings.push(`第 ${turn.number} 次折返在计数 ${turn.count} 越过上限 ${turn.limit}，随后立即反转`);
    }
  }

  let minCount = Number.POSITIVE_INFINITY;
  let maxCount = Number.NEGATIVE_INFINITY;
  for (const record of records) {
    if (record.count < minCount) minCount = record.count;
    if (record.count > maxCount) maxCount = record.count;
  }

  const stats = {
    recordCount: records.length,
    segmentCount: segments.length,
    turnaroundCount: turnarounds.length,
    stopCount: stops.length,
    overLimitTurnaroundCount: turnarounds.filter((turn) => turn.overLimit).length,
    movementCellCount: segments.reduce((sum, segment) => (
      segment.kind === 'move' ? sum + segment.distance : sum
    ), 0),
    minCount: records.length ? minCount : 0,
    maxCount: records.length ? maxCount : 0
  };

  return {
    config,
    name: state.metadata.name ?? options.name ?? null,
    records,
    segments,
    stops,
    turnarounds,
    warnings,
    stats,
    metadata: { ...state.metadata },
    source: options.source ?? null
  };
}

export function parseTape(input, options = {}) {
  if (Array.isArray(input)) {
    const state = {
      buffer: '',
      fullText: '',
      records: input.map((record, index) => {
        const normalized = normalizeRecord(record);
        if (normalized) {
          normalized.seq = record?.seq ?? index + 1;
          if (record?.line != null) normalized.line = record.line;
        }
        return normalized;
      }).filter(Boolean),
      warnings: [],
      metadata: { name: null, config: {} },
      header: null,
      lineNumber: 0
    };
    return finalizeState(state, options);
  }

  if (input && typeof input === 'object') {
    if (Array.isArray(input.records) || Array.isArray(input.items) || Array.isArray(input.data)) {
      const list = input.records ?? input.items ?? input.data;
      const meta = input.meta ?? input.metadata ?? {};
      const metaConfig = {
        ...(meta.config ?? {}),
        ...(typeof meta === 'object' ? meta : {})
      };
      return parseTape(list, { ...options, config: { ...metaConfig, ...(options.config ?? {}) }, name: options.name ?? meta.name ?? input.name ?? null });
    }
    if (typeof input.text === 'string') return parseTape(input.text, options);
    if (input.dir != null || input.count != null || input.direction != null) {
      return parseTape([input], options);
    }
    throw new TypeError('不支持的记录对象');
  }

  if (typeof input !== 'string') {
    throw new TypeError('parseTape 只接受字符串、记录数组或 { records } 数据包');
  }

  const trimmed = input.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return parseTape(JSON.parse(trimmed), options);
    } catch {
      // Fall through to line-oriented parsing for JSONL or damaged JSON.
    }
  }

  const parser = createStreamParser(options);
  parser.push(input);
  return parser.end();
}

export function cellIndex(count, config = DEFAULT_CONFIG) {
  const divisions = config.cellsPerTurn ?? DEFAULT_CONFIG.cellsPerTurn;
  const rounded = Math.round(count);
  return ((rounded % divisions) + divisions) % divisions;
}

export function dialAngle(count, config = DEFAULT_CONFIG) {
  return count * (config.cellDegrees ?? 360 / (config.cellsPerTurn ?? 72));
}

export function normalizedDialAngle(count, config = DEFAULT_CONFIG) {
  const angle = dialAngle(count, config);
  return ((angle % 360) + 360) % 360;
}

export function buildPath(model) {
  const frames = [];
  const indexByRecord = new Array(model.records.length).fill(-1);
  const stopByRecord = new Map(model.stops.map((stop) => [stop.recordIndex, stop]));

  const addFrame = (frame) => {
    frames.push(frame);
    return frames.length - 1;
  };

  const addStopFrame = (recordIndex) => {
    const stop = stopByRecord.get(recordIndex);
    const record = model.records[recordIndex];
    const index = addFrame({
      kind: 'stop',
      count: record.count,
      dir: 'S',
      cell: cellIndex(record.count, model.config),
      recordIndex,
      stopId: stop?.id ?? null,
      durationMs: stop?.durationMs ?? record.durationMs ?? null
    });
    indexByRecord[recordIndex] = index;
    return index;
  };

  const first = model.records[0];
  if (first) {
    const initialDir = model.segments[0]?.dir && model.segments[0].kind === 'move'
      ? model.segments[0].dir
      : first.dir ?? 'S';
    const firstIndex = addFrame({
      kind: 'cell',
      count: first.count,
      dir: initialDir,
      cell: cellIndex(first.count, model.config),
      recordIndex: 0,
      segmentId: null,
      atRecord: true
    });
    indexByRecord[0] = firstIndex;
    if (first.dir === 'S' || stopByRecord.has(0)) addStopFrame(0);
  }

  for (const segment of model.segments) {
    const destinationIndex = segment.toRecordIndex;
    const destination = model.records[destinationIndex];

    if (segment.kind === 'move' && Number.isInteger(segment.distance) && segment.distance > 0) {
      const sign = Math.sign(segment.delta);
      for (let step = 1; step <= segment.distance; step += 1) {
        const count = segment.fromCount + sign * step;
        const atDestination = step === segment.distance;
        addFrame({
          kind: 'cell',
          count,
          dir: segment.dir,
          cell: cellIndex(count, model.config),
          segmentId: segment.id,
          recordIndex: atDestination ? destinationIndex : null,
          atRecord: atDestination
        });
        if (atDestination) indexByRecord[destinationIndex] = frames.length - 1;
      }
    } else {
      const index = addFrame({
        kind: 'cell',
        count: segment.toCount,
        dir: segment.dir,
        cell: cellIndex(segment.toCount, model.config),
        segmentId: segment.id,
        recordIndex: destinationIndex,
        atRecord: true
      });
      indexByRecord[destinationIndex] = index;
    }

    if (destination.dir === 'S' || stopByRecord.has(destinationIndex)) {
      addStopFrame(destinationIndex);
    }
  }

  const turnFrameIndex = new Map();
  for (const turn of model.turnarounds) {
    turnFrameIndex.set(turn.id, indexByRecord[turn.recordIndex]);
  }

  return { frames, indexByRecord, turnFrameIndex };
}

export function localTurnaroundCurve(model, turn, radius = 48) {
  const incoming = model.segments[turn.incomingSegmentId];
  const outgoing = model.segments[turn.outgoingSegmentId];
  const points = [{ x: 0, y: turn.count, kind: 'pivot', dir: turn.fromDir }];
  const before = [];
  const after = [];

  if (incoming?.kind === 'move' && Number.isFinite(incoming.distance)) {
    const take = Math.min(radius, incoming.distance);
    const sign = Math.sign(incoming.delta);
    for (let offset = take; offset >= 1; offset -= 1) {
      before.push({
        x: -offset,
        y: turn.count - sign * offset,
        kind: 'cell',
        dir: incoming.dir
      });
    }
  }

  if (outgoing?.kind === 'move' && Number.isFinite(outgoing.distance)) {
    const take = Math.min(radius, outgoing.distance);
    const sign = Math.sign(outgoing.delta);
    for (let offset = 1; offset <= take; offset += 1) {
      after.push({
        x: offset,
        y: turn.count + sign * offset,
        kind: 'cell',
        dir: outgoing.dir
      });
    }
  }

  return {
    turn,
    points: [...before, ...points, ...after],
    beforeCount: before.length,
    afterCount: after.length,
    radius,
    limit: model.config.countLimit
  };
}

function svgEscape(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function curveTickLabel(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function curveSVG(curve, options = {}) {
  const width = options.width ?? 760;
  const height = options.height ?? 280;
  const margin = { left: 62, right: 20, top: 24, bottom: 38 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const points = curve.points;

  let xMin = Math.min(...points.map((point) => point.x));
  let xMax = Math.max(...points.map((point) => point.x));
  let yMin = Math.min(...points.map((point) => point.y));
  let yMax = Math.max(...points.map((point) => point.y));
  if (xMin === xMax) { xMin -= 1; xMax += 1; }
  const yPadding = Math.max(2, (yMax - yMin) * 0.18);
  yMin -= yPadding;
  yMax += yPadding;

  const sx = (x) => margin.left + ((x - xMin) / (xMax - xMin)) * plotWidth;
  const sy = (y) => margin.top + (1 - ((y - yMin) / (yMax - yMin))) * plotHeight;

  const linePath = points.map((point, index) => (
    `${index === 0 ? 'M' : 'L'}${sx(point.x).toFixed(1)},${sy(point.y).toFixed(1)}`
  )).join(' ');
  const areaPath = `${linePath} L${sx(xMax).toFixed(1)},${(margin.top + plotHeight).toFixed(1)} L${sx(xMin).toFixed(1)},${(margin.top + plotHeight).toFixed(1)} Z`;

  const yGrid = Array.from({ length: 5 }, (_, index) => {
    const value = yMin + ((yMax - yMin) * index) / 4;
    const y = sy(value);
    return `
      <line x1="${margin.left}" y1="${y.toFixed(1)}" x2="${width - margin.right}" y2="${y.toFixed(1)}" stroke="#263241" stroke-width="1"/>
      <text x="${margin.left - 9}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="svg-axis-text">${svgEscape(curveTickLabel(Math.round(value * 10) / 10))}</text>`;
  }).join('');

  const xTicks = [...new Set([xMin, 0, xMax])].sort((a, b) => a - b);
  const xGrid = xTicks.map((value) => {
    const x = sx(value);
    return `
      <line x1="${x.toFixed(1)}" y1="${margin.top}" x2="${x.toFixed(1)}" y2="${margin.top + plotHeight}" stroke="#202b39" stroke-width="1" stroke-dasharray="3 5"/>
      <text x="${x.toFixed(1)}" y="${height - 12}" text-anchor="middle" class="svg-axis-text">${value === 0 ? '折返点' : `${value > 0 ? '+' : ''}${value} 格`}</text>`;
  }).join('');

  let limitLine = '';
  if (Number.isFinite(curve.limit) && curve.limit >= yMin && curve.limit <= yMax) {
    const y = sy(curve.limit);
    limitLine = `
      <line x1="${margin.left}" y1="${y.toFixed(1)}" x2="${width - margin.right}" y2="${y.toFixed(1)}" stroke="#ff5d6c" stroke-width="1.6" stroke-dasharray="8 5"/>
      <text x="${width - margin.right}" y="${(y - 6).toFixed(1)}" text-anchor="end" class="svg-limit-text">计数上限 ${curve.limit}</text>`;
  }

  const cellDots = points
    .filter((point) => point.kind === 'cell')
    .map((point) => `<circle cx="${sx(point.x).toFixed(1)}" cy="${sy(point.y).toFixed(1)}" r="2.3" fill="${point.dir === 'F' ? '#54d6a8' : '#62b7ff'}"/>`)
    .join('');

  const pivot = curve.turn;
  const pivotX = sx(0);
  const pivotY = sy(pivot.count);

  return `
<svg class="curve-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="第${pivot.number}次折返局部计数曲线">
  <defs>
    <linearGradient id="curveAreaGradient" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#4cc2ff" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#4cc2ff" stop-opacity="0.02"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" fill="#111823" rx="14"/>
  ${yGrid}
  ${xGrid}
  ${limitLine}
  <path d="${areaPath}" fill="url(#curveAreaGradient)"/>
  <path d="${linePath}" fill="none" stroke="#7dd3fc" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
  ${cellDots}
  <circle cx="${pivotX.toFixed(1)}" cy="${pivotY.toFixed(1)}" r="10" fill="#ffb020" opacity="0.18"/>
  <circle cx="${pivotX.toFixed(1)}" cy="${pivotY.toFixed(1)}" r="5.6" fill="#ffb020" stroke="#fff4d6" stroke-width="1.6"/>
  <text x="${(pivotX + 12).toFixed(1)}" y="${(pivotY - 12).toFixed(1)}" class="svg-pivot-text">第 ${pivot.number} 次折返 · ${pivot.count} 格</text>
</svg>`;
}

export function overviewSVG(model, selectedTurnId = null) {
  const width = 720;
  const height = 138;
  const margin = { left: 46, right: 16, top: 16, bottom: 26 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const turns = model.turnarounds;
  if (!turns.length) {
    return `
<svg class="overview-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="暂无折返">
  <rect width="${width}" height="${height}" rx="12" fill="#111823"/>
  <text x="${width / 2}" y="${height / 2}" text-anchor="middle" class="svg-axis-text">暂无 F ↔ R 折返</text>
</svg>`;
  }
  const counts = turns.map((turn) => turn.count);
  let yMin = Math.min(0, ...counts);
  let yMax = Math.max(...counts, model.config.countLimit ?? -Infinity);
  const padding = Math.max(4, (yMax - yMin) * 0.12);
  yMin -= padding;
  yMax += padding;

  const sx = (number) => margin.left + ((number - 1) / Math.max(1, turns.length - 1)) * plotWidth;
  const sy = (count) => margin.top + (1 - ((count - yMin) / (yMax - yMin))) * plotHeight;
  const path = turns.map((turn, index) => (
    `${index === 0 ? 'M' : 'L'}${sx(turn.number).toFixed(1)},${sy(turn.count).toFixed(1)}`
  )).join(' ');

  const yGrid = [0, Math.round((yMin + yMax) / 2), Math.round(yMax - padding)].map((value) => {
    const y = sy(value);
    return `<line x1="${margin.left}" y1="${y.toFixed(1)}" x2="${width - margin.right}" y2="${y.toFixed(1)}" stroke="#263241"/>
      <text x="${margin.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="svg-axis-text">${value}</text>`;
  }).join('');

  const xLabels = [1, 16, 32, 48, 64].filter((value) => value <= turns.length);
  const xAxis = xLabels.map((value) => `
    <text x="${sx(value).toFixed(1)}" y="${height - 7}" text-anchor="middle" class="svg-axis-text">${value}</text>`).join('');

  const limitLine = Number.isFinite(model.config.countLimit)
    ? `<line x1="${margin.left}" y1="${sy(model.config.countLimit).toFixed(1)}" x2="${width - margin.right}" y2="${sy(model.config.countLimit).toFixed(1)}" stroke="#ff5d6c" stroke-dasharray="7 4" stroke-width="1.4"/>
       <text x="${width - margin.right}" y="${(sy(model.config.countLimit) - 5).toFixed(1)}" text-anchor="end" class="svg-limit-text">上限 ${model.config.countLimit}</text>`
    : '';

  const dots = turns.map((turn) => {
    const selected = turn.id === selectedTurnId;
    const color = turn.overLimit ? '#ff5d6c' : selected ? '#ffb020' : '#58c7ff';
    return `
      <circle data-turn="${turn.id}" cx="${sx(turn.number).toFixed(1)}" cy="${sy(turn.count).toFixed(1)}" r="11" fill="transparent" class="overview-hit"/>
      <circle data-turn="${turn.id}" cx="${sx(turn.number).toFixed(1)}" cy="${sy(turn.count).toFixed(1)}" r="${selected ? 6 : 4.2}" fill="${color}" stroke="${selected ? '#fff4d6' : '#111823'}" stroke-width="1.4" class="overview-dot"/>`;
  }).join('');

  return `
<svg class="overview-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="64次折返计数概览">
  <rect width="${width}" height="${height}" rx="12" fill="#111823"/>
  ${yGrid}${xAxis}${limitLine}
  <path d="${path}" fill="none" stroke="#3b82f6" stroke-width="1.8" opacity="0.72" stroke-linejoin="round"/>
  ${dots}
</svg>`;
}
