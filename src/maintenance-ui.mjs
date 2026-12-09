import { createMaintenanceEngine } from './maintenance.mjs';
import { parseMaintenanceText } from './maintenance-tape.mjs';
import { MAINTENANCE_SAMPLE } from './maintenance-sample.mjs';

const $ = (id) => document.getElementById(id);

const refs = {
  axisCards: $('axisCards'),
  timeline: $('maintTimeline'),
  ledger: $('maintLedger'),
  replayMeta: $('maintReplayMeta'),
  sampleBtn: $('maintSampleBtn'),
  pasteBtn: $('maintPasteBtn'),
  prevBtn: $('maintPrevBtn'),
  playBtn: $('maintPlayBtn'),
  nextBtn: $('maintNextBtn'),
  resetBtn: $('maintResetBtn'),
  mileageDialog: $('mileageDialog'),
  mileageAxis: $('mileageAxis'),
  mileageDir: $('mileageDir'),
  mileageCount: $('mileageCount'),
  mileagePacket: $('mileagePacket'),
  mileageNote: $('mileageNote'),
  replaceDialog: $('replaceDialog'),
  replaceAxis: $('replaceAxis'),
  replaceShaft: $('replaceShaft'),
  replaceStart: $('replaceStart'),
  replaceNote: $('replaceNote'),
  pasteDialog: $('maintPasteDialog'),
  pasteText: $('maintPasteText')
};

const AXES = ['A', 'B', 'C'];

const state = {
  engine: createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72, 144, 288, 576] }),
  records: [],
  cursor: -1,
  playing: false,
  rafId: 0,
  lastFrame: 0,
  accum: 0
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function resetEngineState() {
  state.engine = createMaintenanceEngine({ cellsPerTurn: 72, thresholds: [72, 144, 288, 576] });
  state.cursor = -1;
}

function resetEngine() {
  resetEngineState();
  stopPlayback();
}

function keepAxesSelectors() {
  const ids = state.engine.axisIds();
  if (ids.length === 0) return;
  for (const select of [refs.mileageAxis, refs.replaceAxis]) {
    const previous = select.value;
    select.innerHTML = ids.map((axisId) => (
      `<option value="${escapeHtml(axisId)}">轴 ${escapeHtml(axisId)}</option>`
    )).join('');
    if (ids.includes(previous)) select.value = previous;
  }
}

function renderAxisCards() {
  const ids = state.engine.axisIds();
  if (ids.length === 0) {
    refs.axisCards.innerHTML = '<div class="empty-panel">尚未登记任何轴。可「按轴登记里程」或载入三轴回放。</div>';
    return;
  }
  refs.axisCards.innerHTML = ids.map((axisId) => {
    const axis = state.engine.axis(axisId);
    const recon = state.engine.reconcile(axisId);
    const current = axis.current;
    const tickets = axis.tickets;
    const claimable = tickets.filter((ticket) => ticket.claimable && !ticket.claimed);
    const ticketRows = tickets.length === 0
      ? '<div class="maint-empty">尚未达到任何里程线</div>'
      : tickets.map((ticket) => {
        const status = ticket.claimed
          ? `<span class="ticket-status claimed">已领取</span>`
          : `<span class="ticket-status ready">可领取</span>`;
        const wait = `到线 → 可领 ${formatNumber(ticket.latencyMs)} ms`;
        return `
          <li class="ticket-row${ticket.claimed ? ' claimed' : ''}">
            <span class="ticket-th">${ticket.threshold} 格</span>
            <span class="ticket-shaft">${escapeHtml(ticket.shaftId)}</span>
            <span class="ticket-mile">${formatNumber(ticket.atMileage)}</span>
            ${status}
            <button type="button" class="btn tiny claim-btn" data-claim="${ticket.id}"
              ${ticket.claimed || !ticket.claimable ? 'disabled' : ''}>
              ${ticket.claimed ? '已领取' : '领取保养票'}
            </button>
            <span class="ticket-latency" title="门槛到达 → 可领取">${wait}</span>
          </li>`;
      }).join('');

    const shaftRows = axis.shafts.map((shaft) => {
      const accrued = shaft.active ? shaft.accumulated : shaft.sealed?.accumulated ?? 0;
      const sealedTag = shaft.active ? '' : '<span class="shaft-tag">旧轴封存</span>';
      return `
        <li class="shaft-row${shaft.active ? ' active' : ''}">
          <span class="shaft-id">${escapeHtml(shaft.id)}</span>
          ${sealedTag}
          <span>起算 ${formatNumber(shaft.startCount)}</span>
          <span>末位 ${formatNumber(shaft.endCount)}</span>
          <span>累计 <strong>${formatNumber(accrued)}</strong></span>
          <span>整圈 ${formatNumber(shaft.turnCount)}</span>
        </li>`;
    }).join('');

    return `
      <article class="axis-card" data-axis="${escapeHtml(axisId)}">
        <div class="axis-head">
          <h3>轴 ${escapeHtml(axisId)}</h3>
          <span class="axis-shafts">${axis.shafts.length} 根物理轴</span>
          <span class="axis-balance ${recon?.balanced ? 'ok' : 'bad'}">
            ${recon?.balanced ? '账目平衡' : '账目不平'}
          </span>
        </div>
        <div class="axis-metrics">
          <div><label>实际位移</label><strong>${formatNumber(axis.totalMovement)}</strong><span>格</span></div>
          <div><label>当前累计</label><strong>${formatNumber(current.accumulated)}</strong><span>格</span></div>
          <div><label>整圈</label><strong>${formatNumber(axis.totalTurns)}</strong><span>圈</span></div>
          <div><label>归零量</label><strong>${formatNumber(recon?.zeroed ?? 0)}</strong><span>格</span></div>
          <div><label>可领票</label><strong class="${claimable.length ? 'hot' : ''}">${claimable.length}</strong><span>张</span></div>
        </div>
        <ul class="shaft-list">${shaftRows}</ul>
        <div class="ticket-block">
          <div class="ticket-block-head">
            <span>门槛票 · 同轴同门槛至多一张</span>
            <span class="ticket-total">${tickets.length} 张</span>
          </div>
          <ul class="ticket-list">${ticketRows}</ul>
        </div>
      </article>`;
  }).join('');
}

function renderTimeline() {
  if (state.records.length === 0) {
    refs.timeline.innerHTML = '<div class="empty-panel">载入三轴回放或粘贴记录后，这里逐条显示每包的转向与维护动作。</div>';
    refs.replayMeta.textContent = '—';
    return;
  }
  const cursor = state.cursor;
  refs.timeline.innerHTML = state.records.map((record, index) => {
    const active = index === cursor ? ' active' : '';
    const done = index <= cursor ? ' done' : '';
    const event = record.event
      ? `<span class="ev-chip ${record.event}">${record.event === 'zero' ? '手动归零' : '换新轴'}</span>`
      : '';
    const dir = record.dir
      ? `<span class="dir-chip ${record.dir.toLowerCase()}">${record.dir}</span>`
      : '';
    const value = record.event
      ? (record.event === 'replace' ? `起算 ${formatNumber(record.startCount)}` : '归零')
      : formatNumber(record.count);
    return `
      <button type="button" class="tl-row${active}${done}" data-record="${index}">
        <span class="tl-axis">${escapeHtml(record.axis ?? '?')}</span>
        <span class="tl-packet">${escapeHtml(record.packetId ?? '')}</span>
        ${dir}${event}
        <span class="tl-value">${value}</span>
      </button>`;
  }).join('');

  const packet = state.records[cursor]?.packetId ?? state.records[0]?.packetId ?? '—';
  refs.replayMeta.textContent = `记录 ${cursor + 1} / ${state.records.length} · 包 ${packet}`;
  const activeRow = refs.timeline.querySelector('.tl-row.active');
  activeRow?.scrollIntoView({ block: 'nearest' });
}

function renderLedger() {
  const ids = state.engine.axisIds();
  const allTickets = ids.flatMap((axisId) => state.engine.tickets({ axis: axisId }));
  const crossPacket = ids.flatMap((axisId) => (
    state.engine.axis(axisId).reversals
      .filter((reversal) => reversal.crossedPacket)
      .map((reversal) => ({ axisId, ...reversal }))
  ));
  const zeroes = ids.flatMap((axisId) => (
    state.engine.axis(axisId).events
      .filter((event) => event.type === 'zero')
      .map((event) => ({ axisId, ...event }))
  ));
  const replacements = ids.flatMap((axisId) => (
    state.engine.axis(axisId).events
      .filter((event) => event.type === 'replace')
      .map((event) => ({ axisId, ...event }))
  ));

  const line = (label, list, render) => `
    <div class="ledger-group">
      <span class="ledger-label">${label}</span>
      <div class="ledger-items">${list.length ? list.map(render).join('') : '<span class="maint-empty">无</span>'}</div>
    </div>`;

  refs.ledger.innerHTML = [
    line('换向跨包', crossPacket, (item) => (
      `<span class="ledger-chip cross">${escapeHtml(item.axisId)} · ${item.fromDir}→${item.toDir} · ${escapeHtml(item.fromPacket ?? '?')}→${escapeHtml(item.toPacket ?? '?')}</span>`
    )),
    line('手动归零', zeroes, (item) => (
      `<span class="ledger-chip zero">${escapeHtml(item.axisId)} · ${formatNumber(item.before)}→0</span>`
    )),
    line('换新轴', replacements, (item) => (
      `<span class="ledger-chip replace">${escapeHtml(item.axisId)} · ${escapeHtml(item.fromShaft ?? '?')}→${escapeHtml(item.toShaft)} · 起算 ${formatNumber(item.startCount)}</span>`
    )),
    line('门槛票', allTickets, (ticket) => (
      `<span class="ledger-chip ticket${ticket.claimed ? ' claimed' : ''}">${escapeHtml(ticket.axis)} · ${ticket.threshold} 格 · ${escapeHtml(ticket.shaftId)} · ${ticket.claimed ? '已领取' : '可领取'}</span>`
    ))
  ].join('');
}

function refresh() {
  keepAxesSelectors();
  renderAxisCards();
  renderTimeline();
  renderLedger();
}

function applyRecord(record) {
  state.engine.ingest(record);
}

function loadRecords(records, label) {
  resetEngine();
  state.records = records.slice();
  for (const record of state.records) applyRecord(record);
  // 默认展示全量结算结果；回放控件可“复位”后从第一条重新推进。
  state.cursor = state.records.length - 1;
  refresh();
  if (label) refs.replayMeta.textContent = `${label} · ${state.records.length} 条`;
}

function advanceCursor(delta) {
  if (state.records.length === 0) return;
  const next = Math.max(-1, Math.min(state.records.length - 1, state.cursor + delta));
  if (next === state.cursor) return;
  if (next > state.cursor) {
    // 前进：只把新增记录送入引擎一次。
    if (state.cursor < 0) resetEngineState();
    for (let i = state.cursor + 1; i <= next; i += 1) state.engine.ingest(state.records[i]);
    state.cursor = next;
    refresh();
  } else {
    rebuildTo(next);
  }
}

function step(delta) {
  stopPlayback();
  advanceCursor(delta);
}

function rebuildTo(targetIndex) {
  const records = state.records.slice();
  resetEngine();
  state.records = records;
  state.cursor = targetIndex;
  for (let i = 0; i <= targetIndex; i += 1) state.engine.ingest(state.records[i]);
  refresh();
}

function togglePlayback() {
  if (state.records.length === 0) return;
  if (state.playing) {
    stopPlayback();
    return;
  }
  if (state.cursor >= state.records.length - 1) {
    rebuildTo(-1);
  }
  state.playing = true;
  refs.playBtn.textContent = '暂停';
  state.lastFrame = performance.now();
  state.accum = 0;
  state.rafId = requestAnimationFrame(tick);
}

function stopPlayback() {
  state.playing = false;
  cancelAnimationFrame(state.rafId);
  if (refs.playBtn) refs.playBtn.textContent = '播放';
}

function tick(now) {
  if (!state.playing) return;
  const delta = Math.min(200, now - state.lastFrame);
  state.lastFrame = now;
  state.accum += delta;
  const perRecordMs = 180;
  while (state.accum >= perRecordMs) {
    state.accum -= perRecordMs;
    if (state.cursor >= state.records.length - 1) {
      stopPlayback();
      return;
    }
    advanceCursor(1);
  }
  state.rafId = requestAnimationFrame(tick);
}

function submitMileage() {
  const axis = refs.mileageAxis.value;
  const dir = refs.mileageDir.value;
  const count = refs.mileageCount.value.trim();
  if (!axis || count === '') {
    refs.mileageCount.focus();
    return;
  }
  const record = {
    axis,
    dir,
    count: Number(count),
    packetId: refs.mileagePacket.value.trim() || null,
    note: refs.mileageNote.value.trim() || null
  };
  state.records.push(record);
  applyRecord(record);
  state.cursor = state.records.length - 1;
  refs.mileageDialog.close();
  refs.mileageCount.value = '';
  refs.mileageNote.value = '';
  refresh();
}

function submitReplace() {
  const axis = refs.replaceAxis.value;
  if (!axis) return;
  const record = {
    axis,
    event: 'replace',
    shaft: refs.replaceShaft.value.trim() || null,
    startCount: refs.replaceStart.value.trim() === '' ? null : Number(refs.replaceStart.value),
    note: refs.replaceNote.value.trim() || null
  };
  state.records.push(record);
  applyRecord(record);
  state.cursor = state.records.length - 1;
  refs.replaceDialog.close();
  refs.replaceShaft.value = '';
  refs.replaceStart.value = '';
  refresh();
}

function bind() {
  if (!refs.sampleBtn) return;

  refs.sampleBtn.addEventListener('click', () => {
    loadRecords(MAINTENANCE_SAMPLE.records.map((record) => ({ ...record })), MAINTENANCE_SAMPLE.name);
  });

  $('mileageBtn')?.addEventListener('click', () => {
    keepAxesSelectors();
    refs.mileageDialog.showModal();
  });
  $('replaceBtn')?.addEventListener('click', () => {
    keepAxesSelectors();
    refs.replaceDialog.showModal();
  });

  $('mileageCancelBtn').addEventListener('click', () => refs.mileageDialog.close());
  $('mileageSubmitBtn').addEventListener('click', submitMileage);
  $('replaceCancelBtn').addEventListener('click', () => refs.replaceDialog.close());
  $('replaceSubmitBtn').addEventListener('click', submitReplace);

  refs.pasteBtn.addEventListener('click', () => {
    refs.pasteDialog.showModal();
  });
  $('maintPasteCancelBtn').addEventListener('click', () => refs.pasteDialog.close());
  $('maintPasteLoadBtn').addEventListener('click', () => {
    const text = refs.pasteText.value.trim();
    if (!text) return;
    loadRecords(parseMaintenanceText(text), '粘贴保养记录');
    refs.pasteDialog.close();
  });

  refs.prevBtn.addEventListener('click', () => step(-1));
  refs.nextBtn.addEventListener('click', () => step(1));
  refs.playBtn.addEventListener('click', togglePlayback);
  refs.resetBtn.addEventListener('click', () => {
    rebuildTo(-1);
  });

  refs.timeline.addEventListener('click', (event) => {
    const row = event.target.closest('[data-record]');
    if (!row) return;
    const target = Number(row.dataset.record);
    stopPlayback();
    if (target >= state.cursor) advanceCursor(target - state.cursor);
    else rebuildTo(target);
  });

  refs.axisCards.addEventListener('click', (event) => {
    const button = event.target.closest('[data-claim]');
    if (!button || button.disabled) return;
    const ticket = state.engine.claim(button.dataset.claim);
    if (!ticket) return;
    button.disabled = true;
    refresh();
  });

  window.addEventListener('beforeunload', stopPlayback);
}

bind();
refresh();
loadRecords(MAINTENANCE_SAMPLE.records.map((record) => ({ ...record })), MAINTENANCE_SAMPLE.name);

window.HandwheelMaintenance = {
  get engine() { return state.engine; },
  get records() { return state.records; },
  get cursor() { return state.cursor; },
  loadSample: () => loadRecords(MAINTENANCE_SAMPLE.records.map((record) => ({ ...record })), MAINTENANCE_SAMPLE.name),
  loadText: (text) => loadRecords(parseMaintenanceText(text), '粘贴保养记录'),
  claim: (ticketId) => {
    const ticket = state.engine.claim(ticketId);
    refresh();
    return ticket;
  },
  step,
  stop: stopPlayback
};
