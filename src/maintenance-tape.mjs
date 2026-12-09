import { normalizeDirection, parseNumber } from './core.mjs';

const KEY_ALIASES = new Map([
  ['x', 'axis'], ['axis', 'axis'], ['axisid', 'axis'], ['channel', 'axis'], ['轴', 'axis'], ['轴号', 'axis'],
  ['t', 'time'], ['time', 'time'], ['ts', 'time'], ['时间', 'time'],
  ['d', 'dir'], ['dir', 'dir'], ['direction', 'dir'], ['方向', 'dir'],
  ['c', 'count'], ['count', 'count'], ['pos', 'count'], ['position', 'count'], ['计数', 'count'],
  ['m', 'durationMs'], ['duration', 'durationMs'], ['durationms', 'durationMs'], ['ms', 'durationMs'], ['时长', 'durationMs'],
  ['ev', 'event'], ['event', 'event'], ['op', 'event'], ['operation', 'event'], ['动作', 'event'],
  ['p', 'packetId'], ['packet', 'packetId'], ['packetid', 'packetId'], ['包', 'packetId'],
  ['sc', 'startCount'], ['startcount', 'startCount'], ['start', 'startCount'], ['起点', 'startCount'], ['起算点', 'startCount'],
  ['sh', 'shaft'], ['shaft', 'shaft'], ['shaftid', 'shaft'], ['新轴', 'shaft'],
  ['n', 'note'], ['note', 'note'], ['备注', 'note'],
  ['q', 'seq'], ['seq', 'seq'], ['序号', 'seq'],
  ['delta', 'delta'], ['增量', 'delta']
]);

function canonicalKey(token) {
  const normalized = token.trim().toLowerCase().replace(/[_\s-]+/g, '');
  return KEY_ALIASES.get(normalized) ?? null;
}

function parseEventToken(token) {
  if (token == null) return null;
  const normalized = String(token).trim().toLowerCase();
  if (['zero', 'reset', 'tare', '归零', '置零', '清零'].includes(normalized)) return 'zero';
  if (['replace', 'newshaft', 'new_shaft', '换轴', '新轴', '换新轴'].includes(normalized)) return 'replace';
  return null;
}

function numericOrNull(value) {
  const number = parseNumber(value);
  return Number.isFinite(number) ? number : null;
}

export function parseMaintenanceLine(line, fallbackSeq = null) {
  const text = String(line ?? '').replace(/^﻿/, '').trim();
  if (!text || /^\s*(?:#|\/\/|;)/.test(text)) return null;

  if (text.startsWith('{')) {
    try {
      const object = JSON.parse(text);
      const record = normalizeJsonRecord(object);
      if (record) {
        if (fallbackSeq != null && record.seq == null) record.seq = fallbackSeq;
        return record;
      }
    } catch {
      // fall through to token parsing
    }
  }

  const tokens = text.split(/[\s,;]+/).filter(Boolean);
  if (tokens.length === 0) return null;

  const record = {};

  if (!tokens[0].includes('=')) {
    record.axis = tokens[0];
    if (tokens.length >= 3 && !tokens[1].includes('=') && !tokens[2].includes('=')
      && normalizeDirection(tokens[1]) != null) {
      record.dir = normalizeDirection(tokens[1]);
      record.count = numericOrNull(tokens[2]);
      for (let i = 3; i < tokens.length; i += 1) {
        const eq = tokens[i].indexOf('=');
        if (eq >= 0) assignKeyed(record, tokens[i].slice(0, eq), tokens[i].slice(eq + 1));
      }
    } else {
      const event = parseEventToken(tokens[1]);
      if (event) record.event = event;
      const start = event ? 2 : 1;
      for (let i = start; i < tokens.length; i += 1) {
        const eq = tokens[i].indexOf('=');
        if (eq >= 0) assignKeyed(record, tokens[i].slice(0, eq), tokens[i].slice(eq + 1));
      }
    }
  } else {
    for (const token of tokens) {
      const eq = token.indexOf('=');
      if (eq < 0) continue;
      assignKeyed(record, token.slice(0, eq), token.slice(eq + 1));
    }
  }

  if (fallbackSeq != null && record.seq == null) record.seq = fallbackSeq;
  return Object.keys(record).length > 0 ? record : null;
}

function normalizeJsonRecord(object) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) return null;
  const record = {};
  for (const [key, value] of Object.entries(object)) {
    const canonical = canonicalKey(key);
    if (!canonical) continue;
    if (canonical === 'event') {
      record.event = parseEventToken(value) ?? String(value);
    } else if (canonical === 'dir') {
      record.dir = normalizeDirection(value);
    } else if (['count', 'time', 'durationMs', 'startCount', 'seq', 'delta'].includes(canonical)) {
      record[canonical] = numericOrNull(value);
    } else {
      record[canonical] = value;
    }
  }
  return Object.keys(record).length > 0 ? record : null;
}

function assignKeyed(record, rawKey, rawValue) {
  const key = canonicalKey(rawKey);
  if (!key) return;
  if (key === 'count' || key === 'time' || key === 'durationMs'
    || key === 'startCount' || key === 'seq' || key === 'delta') {
    record[key] = numericOrNull(rawValue);
  } else if (key === 'dir') {
    record.dir = normalizeDirection(rawValue);
  } else if (key === 'event') {
    record.event = parseEventToken(rawValue) ?? rawValue;
  } else {
    record[key] = rawValue;
  }
}

export function parseMaintenanceText(text) {
  const records = [];
  const lines = text.split(/\r\n|\n|\r/);
  let seq = 0;
  for (const line of lines) {
    const record = parseMaintenanceLine(line, seq + 1);
    if (!record) continue;
    seq += 1;
    records.push(record);
  }
  return records;
}

export function createMaintenanceParser() {
  let buffer = '';
  let seq = 0;
  const records = [];

  const consume = (line) => {
    const record = parseMaintenanceLine(line, seq + 1);
    if (!record) return;
    seq += 1;
    records.push(record);
  };

  return {
    records,
    push(chunk) {
      if (chunk == null) return;
      buffer += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        consume(line);
      }
    },
    end() {
      if (buffer.trim()) consume(buffer);
      buffer = '';
      return records;
    }
  };
}

export function serializeMaintenanceRecord(record) {
  const parts = [`X=${record.axis}`];
  if (record.seq != null) parts.push(`Q=${record.seq}`);
  if (record.event) {
    parts.push(`EV=${record.event}`);
    if (record.shaft) parts.push(`SH=${record.shaft}`);
    if (record.startCount != null) parts.push(`SC=${record.startCount}`);
  } else {
    if (record.dir) parts.push(`D=${record.dir}`);
    if (record.count != null) parts.push(`C=${record.count}`);
    if (record.durationMs != null) parts.push(`M=${record.durationMs}`);
  }
  if (record.time != null) parts.push(`T=${record.time}`);
  if (record.packetId) parts.push(`P=${record.packetId}`);
  if (record.note) parts.push(`N=${record.note}`);
  return parts.join(' ');
}

export function serializeMaintenanceRecords(records, header = []) {
  const lines = [...header];
  for (const record of records) lines.push(serializeMaintenanceRecord(record));
  return `${lines.join('\n')}\n`;
}
