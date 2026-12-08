import {
  parseTape,
  createStreamParser,
  buildPath,
  localTurnaroundCurve,
  curveSVG,
  overviewSVG,
  cellIndex,
  dialAngle,
  DIRECTIONS
} from './core.mjs';
import { SAMPLE_TAPE } from './sample-tape.mjs';

const $ = (id) => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';
const CELL_FRAME_MS = 18;

const refs = {
  fixedTicks: $('fixedTicks'),
  wheelGroup: $('wheelGroup'),
  dialState: $('dialState'),
  countReadout: $('countReadout'),
  angleReadout: $('angleReadout'),
  cellReadout: $('cellReadout'),
  playBtn: $('playBtn'),
  speedSelect: $('speedSelect'),
  scrubber: $('scrubber'),
  frameMeta: $('frameMeta'),
  turnList: $('turnList'),
  recordBody: $('recordBody'),
  turnCount: $('turnCount'),
  recordCount: $('recordCount'),
  turnPanel: $('turnPanel'),
  recordPanel: $('recordPanel'),
  tabTurns: $('tabTurns'),
  tabRecords: $('tabRecords'),
  curveHost: $('curveHost'),
  curveCard: document.querySelector('.curve-card'),
  overviewHost: $('overviewHost'),
  selectionSummary: $('selectionSummary'),
  selectPerf: $('selectPerf'),
  warnings: $('warnings'),
  loadStatus: $('loadStatus'),
  fileInput: $('fileInput'),
  pasteDialog: $('pasteDialog'),
  pasteText: $('pasteText'),
  dropOverlay: $('dropOverlay')
};

let model = null;
let path = null;
let cursor = 0;
let selectedTurnId = null;
let currentTickEl = null;
let tickEls = [];
let playing = false;
let rafId = 0;
let lastFrameTime = 0;
let frameAccumulator = 0;
let speed = Number(refs.speedSelect.value || 1);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function directionLabel(code) {
  return DIRECTIONS[code]?.label ?? code ?? '—';
}

function formatCount(value) {
  if (!Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function formatTime(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  return `${(ms / 1000).toFixed(2)}s`;
}

function buildDialTicks(divisions) {
  refs.fixedTicks.innerHTML = '';
  tickEls = [];
  const majorStep = divisions % 10 === 0 ? 10
    : divisions % 6 === 0 ? 6
      : Math.max(1, Math.round(divisions / 12));

  for (let i = 0; i < divisions; i += 1) {
    const angle = (i * 360) / divisions;
    const radians = (angle * Math.PI) / 180;
    const major = i % majorStep === 0;
    const innerRadius = major ? 187 : 196;
    const outerRadius = 207;
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(240 + innerRadius * Math.sin(radians)));
    line.setAttribute('y1', String(240 - innerRadius * Math.cos(radians)));
    line.setAttribute('x2', String(240 + outerRadius * Math.sin(radians)));
    line.setAttribute('y2', String(240 - outerRadius * Math.cos(radians)));
    line.setAttribute('class', `tick${major ? ' major' : ''}`);
    line.dataset.cell = String(i);
    refs.fixedTicks.appendChild(line);
    tickEls.push(line);

    if (major) {
      const labelRadius = 170;
      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('x', String(240 + labelRadius * Math.sin(radians)));
      text.setAttribute('y', String(240 - labelRadius * Math.cos(radians)));
      text.setAttribute('class', 'tick-label');
      text.setAttribute('font-size', divisions > 80 ? '11' : '13');
      text.textContent = String(i);
      refs.fixedTicks.appendChild(text);
    }
  }
  currentTickEl = null;
}

function renderFrame() {
  if (!model || !path) return;
  const frame = path.frames[cursor];
  if (!frame) return;

  refs.wheelGroup.setAttribute('transform', `rotate(${dialAngle(frame.count, model.config)} 240 240)`);

  const stateCode = frame.kind === 'stop' ? 'S' : frame.dir;
  refs.dialState.className = `state-badge ${stateCode}`;
  refs.dialState.textContent = `${directionLabel(stateCode)} ${stateCode}`;

  refs.countReadout.textContent = formatCount(frame.count);
  const angle = ((dialAngle(frame.count, model.config) % 360) + 360) % 360;
  refs.angleReadout.textContent = `${angle.toFixed(1)}°`;
  refs.cellReadout.textContent = `${frame.cell}/${model.config.cellsPerTurn}`;

  if (currentTickEl) currentTickEl.classList.remove('current');
  currentTickEl = tickEls[frame.cell] ?? null;
  currentTickEl?.classList.add('current');

  refs.scrubber.value = String(cursor);
  const phase = frame.kind === 'stop'
    ? `停转保持 ${frame.durationMs ? `${(frame.durationMs / 1000).toFixed(1)}s` : ''}`
    : directionLabel(frame.dir);
  refs.frameMeta.textContent = `帧 ${cursor + 1} / ${path.frames.length} · ${phase} · 格位 ${frame.cell}`;

  if (frame.recordIndex != null) highlightRecord(frame.recordIndex);
}

function highlightRecord(recordIndex) {
  const rows = refs.recordBody.querySelectorAll('tr[data-record]');
  rows.forEach((row) => {
    row.classList.toggle('current', Number(row.dataset.record) === recordIndex);
  });
}

function renderTurnList() {
  refs.turnCount.textContent = String(model.turnarounds.length);
  if (!model.turnarounds.length) {
    refs.turnList.innerHTML = '<div class="empty-panel">未检测到正转 / 反转折返</div>';
    return;
  }
  refs.turnList.innerHTML = model.turnarounds.map((turn) => {
    const active = turn.id === selectedTurnId ? ' active' : '';
    const over = turn.overLimit
      ? `<span class="over-tag">越限 +${turn.crossAmount}</span>`
      : '';
    return `
      <button type="button" class="turn-btn${active}" data-turn="${turn.id}" aria-pressed="${turn.id === selectedTurnId}">
        <span class="turn-number">${String(turn.number).padStart(2, '0')}</span>
        <span class="turn-route">
          <span class="${turn.fromDir.toLowerCase()}">${directionLabel(turn.fromDir)}</span>
          →
          <span class="${turn.toDir.toLowerCase()}">${directionLabel(turn.toDir)}</span>
        </span>
        <span class="turn-meta">
          <span class="turn-count">${formatCount(turn.count)} 格</span>
          ${over}
        </span>
      </button>`;
  }).join('');
}

function renderRecordTable() {
  refs.recordCount.textContent = String(model.records.length);
  refs.recordBody.innerHTML = model.records.map((record, index) => {
    const time = record.timeMs != null
      ? formatTime(record.timeMs)
      : escapeHtml(record.time);
    const dir = record.dir ?? 'S';
    return `
      <tr data-record="${index}">
        <td>${index + 1}</td>
        <td class="time">${time}</td>
        <td><span class="dir-chip ${dir.toLowerCase()}">${DIRECTIONS[dir]?.short ?? dir}</span></td>
        <td class="num">${formatCount(record.count)}</td>
        <td class="note" title="${escapeHtml(record.note)}">${escapeHtml(record.note)}</td>
      </tr>`;
  }).join('');
}

function renderWarnings() {
  if (!model.warnings.length) {
    refs.warnings.hidden = true;
    refs.warnings.innerHTML = '';
    return;
  }
  refs.warnings.hidden = false;
  const visible = model.warnings.slice(0, 6);
  const extra = model.warnings.length > visible.length ? `<li>另有 ${model.warnings.length - visible.length} 条提示</li>` : '';
  refs.warnings.innerHTML = `<strong>记录核对提示（${model.warnings.length}）</strong><ul>${visible.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}${extra}</ul>`;
}

function renderOverview() {
  if (!model.turnarounds.length) {
    refs.overviewHost.innerHTML = '<div class="empty-panel overview-empty">当前记录没有 F ↔ R 折返</div>';
    return;
  }
  refs.overviewHost.innerHTML = overviewSVG(model, selectedTurnId);
}

function renderLoadStatus(source, parseMs) {
  const stats = model.stats;
  const throughput = parseMs > 0 ? Math.round((stats.recordCount / parseMs) * 1000) : null;
  const throughputText = throughput == null
    ? ''
    : ` · 读取 ${(throughput / 10000).toFixed(1)} 万项/秒`;
  refs.loadStatus.innerHTML = `
    来源：${escapeHtml(source)}<br>
    记录 <strong>${stats.recordCount}</strong> 条 ·
    折返 <strong>${stats.turnaroundCount}</strong> 次 ·
    停转 <strong>${stats.stopCount}</strong> 段 ·
    越限折返 <strong>${stats.overLimitTurnaroundCount}</strong> 次<br>
    解析耗时 ${parseMs.toFixed(2)} ms${throughputText}
  `;
}

function loadModel(nextModel, source, parseMs = 0) {
  stopPlayback();
  model = nextModel;
  path = buildPath(model);
  cursor = 0;
  selectedTurnId = model.turnarounds.length > 0 ? 0 : null;

  buildDialTicks(model.config.cellsPerTurn);
  refs.scrubber.max = String(Math.max(0, path.frames.length - 1));
  refs.scrubber.value = '0';

  renderTurnList();
  renderRecordTable();
  renderWarnings();
  renderOverview();
  renderLoadStatus(source, parseMs);
  renderFrame();

  if (selectedTurnId != null) {
    renderSelectedTurn(selectedTurnId, { seek: false, measure: false });
  } else {
    refs.curveHost.classList.add('empty');
    refs.curveHost.innerHTML = '<div class="empty-panel">这些记录没有可点选的正反转折返；仍可使用下方控制逐格核对。</div>';
    refs.selectionSummary.textContent = '当前记录未检测到折返。';
    refs.selectPerf.textContent = '— ms';
  }
}

function renderSelectedTurn(id, { measure = true } = {}) {
  if (!model) return;
  const turn = model.turnarounds.find((item) => item.id === id);
  if (!turn) return;

  const started = performance.now();
  selectedTurnId = id;
  const curve = localTurnaroundCurve(model, turn, 56);
  refs.curveHost.classList.remove('empty');
  refs.curveHost.innerHTML = curveSVG(curve);

  const limitText = Number.isFinite(turn.limit)
    ? `计数上限 ${turn.limit}，当前 ${turn.count} 格`
    : '未设置计数上限';
  const overText = turn.overLimit
    ? `<span class="danger">越过上限 +${turn.crossAmount} 后立刻反转</span>`
    : '未越过计数上限';

  refs.selectionSummary.innerHTML = `
    <div>第 <strong>${turn.number}</strong> / ${model.turnarounds.length} 次折返 · 记录 #${turn.seq}</div>
    <div class="route">
      <span class="${turn.fromDir.toLowerCase()}">${directionLabel(turn.fromDir)}</span>
      →
      <span class="${turn.toDir.toLowerCase()}">${directionLabel(turn.toDir)}</span>
      · ${formatCount(turn.count)} 格
    </div>
    <div>${limitText} · 局部含前行 ${curve.beforeCount} 格、后续 ${curve.afterCount} 格 · ${overText}</div>
  `;

  renderTurnList();
  renderOverview();

  const updateMs = performance.now() - started;
  if (measure) {
    refs.selectPerf.textContent = `选点 ${updateMs.toFixed(2)} ms`;
    requestAnimationFrame(() => {
      refs.selectPerf.title = `点选到下一帧绘制约 ${(performance.now() - started).toFixed(2)} ms`;
    });
  }
  window.__lastTurnSelectionMs = updateMs;
}

function selectTurnaround(id, options = {}) {
  if (!model) return;
  renderSelectedTurn(id);
  const frameIndex = path.turnFrameIndex.get(id);
  if (options.seek !== false && frameIndex != null && frameIndex >= 0) {
    seekFrame(frameIndex, { pause: true });
  }
  if (window.matchMedia('(max-width: 820px)').matches) {
    refs.curveCard.scrollIntoView({ block: 'start', behavior: 'auto' });
  }
}

function seekFrame(index, { pause = true } = {}) {
  if (!path) return;
  if (pause) stopPlayback();
  cursor = Math.max(0, Math.min(path.frames.length - 1, index));
  renderFrame();
}

function stepBy(delta) {
  seekFrame(cursor + delta);
}

function togglePlayback() {
  if (!path) return;
  if (playing) {
    stopPlayback();
    return;
  }
  if (cursor >= path.frames.length - 1) cursor = 0;
  playing = true;
  refs.playBtn.textContent = '暂停';
  lastFrameTime = performance.now();
  frameAccumulator = 0;
  rafId = requestAnimationFrame(tickPlayback);
}

function stopPlayback() {
  playing = false;
  cancelAnimationFrame(rafId);
  refs.playBtn.textContent = '播放';
}

function tickPlayback(now) {
  if (!playing || !path) return;
  const deltaTime = Math.min(100, now - lastFrameTime);
  lastFrameTime = now;
  frameAccumulator += deltaTime * speed;

  let frame = path.frames[cursor];
  let frameDuration = frame.kind === 'stop'
    ? frame.durationMs ?? 700
    : CELL_FRAME_MS;

  while (frameAccumulator >= frameDuration) {
    frameAccumulator -= frameDuration;
    if (cursor >= path.frames.length - 1) {
      stopPlayback();
      return;
    }
    cursor += 1;
    renderFrame();
    frame = path.frames[cursor];
    frameDuration = frame.kind === 'stop'
      ? frame.durationMs ?? 700
      : CELL_FRAME_MS;
  }

  rafId = requestAnimationFrame(tickPlayback);
}

function loadText(text, source) {
  try {
    const started = performance.now();
    const nextModel = parseTape(text, { source });
    const parseMs = performance.now() - started;
    loadModel(nextModel, source, parseMs);
  } catch (error) {
    refs.loadStatus.innerHTML = `<span style="color:var(--danger)">载入失败：${escapeHtml(error.message)}</span>`;
    console.error(error);
  }
}

async function loadFile(file) {
  if (!file) return;
  try {
    const started = performance.now();
    const parser = createStreamParser({ source: file.name });
    const decoder = new TextDecoder();
    for await (const chunk of file.stream()) {
      parser.push(decoder.decode(chunk, { stream: true }));
    }
    parser.push(decoder.decode());
    const nextModel = parser.end();
    const parseMs = performance.now() - started;
    loadModel(nextModel, file.name, parseMs);
  } catch (error) {
    refs.loadStatus.innerHTML = `<span style="color:var(--danger)">文件读取失败：${escapeHtml(error.message)}</span>`;
    console.error(error);
  }
}

function loadSample() {
  const started = performance.now();
  const nextModel = parseTape(SAMPLE_TAPE, { source: SAMPLE_TAPE.name });
  const parseMs = performance.now() - started;
  loadModel(nextModel, SAMPLE_TAPE.name, parseMs);
}

function bindEvents() {
  $('sampleBtn').addEventListener('click', loadSample);
  $('openFileBtn').addEventListener('click', () => refs.fileInput.click());

  refs.fileInput.addEventListener('change', () => {
    const file = refs.fileInput.files?.[0];
    loadFile(file);
    refs.fileInput.value = '';
  });

  $('pasteBtn').addEventListener('click', () => refs.pasteDialog.showModal());
  $('pasteCancelBtn').addEventListener('click', () => refs.pasteDialog.close());
  $('pasteLoadBtn').addEventListener('click', () => {
    const text = refs.pasteText.value.trim();
    if (!text) {
      refs.pasteText.focus();
      return;
    }
    loadText(text, '粘贴记录');
    refs.pasteDialog.close();
  });

  refs.playBtn.addEventListener('click', togglePlayback);
  $('firstBtn').addEventListener('click', () => seekFrame(0));
  $('prevBtn').addEventListener('click', () => stepBy(-1));
  $('nextBtn').addEventListener('click', () => stepBy(1));
  $('lastBtn').addEventListener('click', () => seekFrame(path ? path.frames.length - 1 : 0));
  refs.scrubber.addEventListener('input', () => seekFrame(Number(refs.scrubber.value)));
  refs.speedSelect.addEventListener('change', () => {
    speed = Number(refs.speedSelect.value) || 1;
  });

  $('prevTurnBtn').addEventListener('click', () => {
    if (!model?.turnarounds.length) return;
    const current = selectedTurnId ?? 0;
    selectTurnaround(Math.max(0, current - 1));
  });
  $('nextTurnBtn').addEventListener('click', () => {
    if (!model?.turnarounds.length) return;
    const current = selectedTurnId ?? -1;
    selectTurnaround(Math.min(model.turnarounds.length - 1, current + 1));
  });

  refs.turnList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-turn]');
    if (button) selectTurnaround(Number(button.dataset.turn));
  });

  refs.overviewHost.addEventListener('click', (event) => {
    const target = event.target.closest('[data-turn]');
    if (target) selectTurnaround(Number(target.dataset.turn));
  });

  refs.recordBody.addEventListener('click', (event) => {
    const row = event.target.closest('tr[data-record]');
    if (!row || !path) return;
    const recordIndex = Number(row.dataset.record);
    const frameIndex = path.indexByRecord[recordIndex];
    if (frameIndex >= 0) seekFrame(frameIndex);
  });

  refs.tabTurns.addEventListener('click', () => setTab('turns'));
  refs.tabRecords.addEventListener('click', () => setTab('records'));

  let dragDepth = 0;
  window.addEventListener('dragenter', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragDepth += 1;
    refs.dropOverlay.hidden = false;
  });
  window.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  window.addEventListener('dragleave', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) refs.dropOverlay.hidden = true;
  });
  window.addEventListener('drop', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragDepth = 0;
    refs.dropOverlay.hidden = true;
    loadFile(event.dataTransfer.files?.[0]);
  });

  window.addEventListener('keydown', (event) => {
    if (refs.pasteDialog.open) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (event.code === 'Space' && tag !== 'BUTTON') {
      event.preventDefault();
      togglePlayback();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      stepBy(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      stepBy(1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      seekFrame(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      seekFrame(path ? path.frames.length - 1 : 0);
    }
  });

  window.addEventListener('beforeunload', stopPlayback);
}

function setTab(tab) {
  const turnsActive = tab === 'turns';
  refs.turnPanel.hidden = !turnsActive;
  refs.recordPanel.hidden = turnsActive;
  refs.tabTurns.classList.toggle('active', turnsActive);
  refs.tabRecords.classList.toggle('active', !turnsActive);
  refs.tabTurns.setAttribute('aria-selected', String(turnsActive));
  refs.tabRecords.setAttribute('aria-selected', String(!turnsActive));
}

window.HandwheelReplay = {
  get model() { return model; },
  get path() { return path; },
  get cursor() { return cursor; },
  selectTurnaround,
  loadText,
  loadSample,
  stop: stopPlayback
};

buildDialTicks(72);
bindEvents();
loadSample();
