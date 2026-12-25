import { parseInput, describeRoot, formatBytes, utf8Length, snippet } from './core/json.js';
import { createTree, previewNode } from './core/tree.js';
import { searchValue } from './core/search.js';
import { findTableSource, buildTableModel, tableCell, tableCellValue } from './core/table.js';

const ROW_H = 24;
const TABLE_ROW_H = 28;
const TABLE_INDEX_W = 52;
const MAX_HISTORY = 10;
const OVERSCAN = 6;
const MAX_STRING_PREVIEW = 400;
const MAX_RAW_CHARS = 2_000_000;
const MAX_ERROR_PRE_CHARS = 200_000;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const SEARCH_DEBOUNCE = 160;

const $ = (id) => document.getElementById(id);

const els = {
  topbar: $('topbar'),
  brand: $('brand'),
  viewerTools: $('viewer-tools'),
  searchBox: $('search-box'),
  searchInput: $('search-input'),
  searchCount: $('search-count'),
  searchPrev: $('search-prev'),
  searchNext: $('search-next'),
  modeToggle: $('mode-toggle'),
  copyJsonBtn: $('copy-json-btn'),
  historyBtn: $('history-btn'),
  historyCount: $('history-count'),
  historyPop: $('history-pop'),
  openFileBtn: $('open-file-btn'),
  fileInput: $('file-input'),
  pasteView: $('paste-view'),
  pasteInput: $('paste-input'),
  parseBtn: $('parse-btn'),
  clearBtn: $('clear-btn'),
  pasteStatus: $('paste-status'),
  historyInlineList: $('history-inline-list'),
  errorView: $('error-view'),
  errorMessage: $('error-message'),
  errorDetails: $('error-details'),
  errorPre: $('error-pre'),
  errorBackBtn: $('error-back-btn'),
  viewerView: $('viewer-view'),
  backBtn: $('back-btn'),
  metaInfo: $('meta-info'),
  collapseBtn: $('collapse-btn'),
  treeWrap: $('tree-wrap'),
  treeSpacer: $('tree-spacer'),
  treeRows: $('tree-rows'),
  tableWrap: $('table-wrap'),
  tableInner: $('table-inner'),
  tableHead: $('table-head'),
  tableBody: $('table-body'),
  tableRows: $('table-rows'),
  rawPre: $('raw-pre'),
  contextMenu: $('context-menu'),
  toast: $('toast'),
  dropOverlay: $('drop-overlay'),
};

function emptySearch() {
  return { query: '', matches: [], truncated: false, index: -1, currentNodeId: null };
}

const state = {
  view: 'paste', // paste | error | viewer
  draft: '',
  result: null,
  document: null, // { value, text, synthetic, pieceCount }
  tree: null, // createTree() 模型
  table: null, // buildTableModel() 模型
  mode: 'tree', // tree | table | raw
  search: emptySearch(),
  selectedNodeId: null,
  tableSelectedRow: -1,
  history: [],
  nextHistoryId: 1,
  historyOpen: false,
};

let toastTimer = 0;
let searchTimer = 0;
let treeScrollRaf = 0;
let tableScrollRaf = 0;
let dragDepth = 0;
let menuNode = null;

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

function documentInfo(doc) {
  if (!doc._info) {
    doc._info = { desc: describeRoot(doc.value), bytes: utf8Length(doc.text) };
  }
  return doc._info;
}

function isContainer(node) {
  return node.type === 'object' || node.type === 'array';
}

function showToast(msg, ms = 1800) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), ms);
}

async function copyText(text, okMsg = '已复制') {
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.left = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
  }
  showToast(ok ? okMsg : '复制失败，请手动复制');
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 往元素里写文本，并把 query 的所有出现位置包成 <mark> */
function appendHighlighted(parent, text, query) {
  if (!query) {
    parent.appendChild(document.createTextNode(text));
    return;
  }
  let re;
  try {
    re = new RegExp(escapeRegExp(query), 'gi');
  } catch {
    parent.appendChild(document.createTextNode(text));
    return;
  }
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
    const mark = document.createElement('mark');
    mark.className = 'hl';
    mark.textContent = m[0];
    parent.appendChild(mark);
    last = m.index + m[0].length;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

/* ------------------------------------------------------------------ */
/* 视图切换                                                            */
/* ------------------------------------------------------------------ */

function setView(name) {
  state.view = name;
  document.body.dataset.view = name;
  els.pasteView.classList.toggle('hidden', name !== 'paste');
  els.errorView.classList.toggle('hidden', name !== 'error');
  els.viewerView.classList.toggle('hidden', name !== 'viewer');
  els.viewerTools.classList.toggle('hidden', name !== 'viewer');
  if (name === 'paste') els.pasteInput.value = state.draft;
}

function showPasteView() {
  closeHistoryPopover();
  hideContextMenu();
  setView('paste');
  els.pasteStatus.textContent = '';
  requestAnimationFrame(() => els.pasteInput.focus());
}

function parseDraft(text) {
  const raw = text == null ? '' : String(text);
  if (raw.trim().length === 0) {
    els.pasteStatus.textContent = '请先粘贴 logcat 或 JSON 内容';
    els.pasteInput.focus();
    return;
  }
  state.draft = raw;
  const result = parseInput(raw);
  if (result.document) {
    openResult(result, raw, { fromHistory: false });
  } else {
    showError(result);
  }
}

function openResult(result, input, { fromHistory = false } = {}) {
  const doc = result.document;
  if (!doc) {
    showError(result);
    return;
  }
  state.result = result;
  state.document = doc;
  if (input != null) state.draft = input;
  state.selectedNodeId = null;
  state.tableSelectedRow = -1;
  state.search = emptySearch();
  els.searchInput.value = '';
  updateSearchUI();
  els.pasteStatus.textContent = '';
  closeHistoryPopover();
  hideContextMenu();

  state.tree = createTree(doc.value);
  state.tree.autoExpand({ maxRows: 1000, maxDepth: 2 });
  const source = findTableSource(doc.value);
  state.table = source ? buildTableModel(source) : null;
  // 像 props 这样的对象数组默认用表格展示，一眼就能看到每条记录的 name / id / price
  state.mode = state.table && state.table.preferred ? 'table' : 'tree';

  setView('viewer');
  els.treeWrap.scrollTop = 0;
  els.tableWrap.scrollTop = 0;
  updateMetaInfo();
  showModeUI();
  if (state.mode === 'tree') renderTree();
  if (!fromHistory) pushHistory(state.draft, doc);
}

function showError(result) {
  state.result = result;
  state.document = null;
  state.tree = null;
  state.table = null;
  state.selectedNodeId = null;
  closeHistoryPopover();
  hideContextMenu();
  els.errorMessage.textContent = result.message || '没有找到合法 JSON';
  const diag = result.diagnostics && result.diagnostics[0];
  const cleaned = diag && diag.group ? diag.group.text : '';
  if (cleaned) {
    els.errorDetails.classList.remove('hidden');
    els.errorPre.textContent =
      cleaned.length > MAX_ERROR_PRE_CHARS
        ? cleaned.slice(0, MAX_ERROR_PRE_CHARS) + '\n…（共 ' + cleaned.length + ' 字符，仅显示前 ' + MAX_ERROR_PRE_CHARS + ' 字符）'
        : cleaned;
    els.errorDetails.open = false;
  } else {
    els.errorDetails.classList.add('hidden');
    els.errorPre.textContent = '';
  }
  setView('error');
}

/* ------------------------------------------------------------------ */
/* 文档展示：树 / 表格 / 原文                                          */
/* ------------------------------------------------------------------ */

function updateMetaInfo() {
  const doc = state.document;
  if (!doc) return;
  const info = documentInfo(doc);
  let text = info.desc + ' · ' + formatBytes(info.bytes);
  if (doc.synthetic) text += ' · 合并自 ' + doc.pieceCount + ' 段';
  if (state.mode === 'table' && state.table) {
    text += ' · ' + state.table.label + '（' + state.table.rowCount + ' 行 × ' + state.table.columns.length + ' 列）';
  }
  els.metaInfo.textContent = text;
}

function showModeUI() {
  const treeMode = state.mode === 'tree';
  const tableMode = state.mode === 'table';
  const rawMode = state.mode === 'raw';
  els.treeWrap.classList.toggle('hidden', !treeMode);
  els.tableWrap.classList.toggle('hidden', !tableMode);
  els.rawPre.classList.toggle('hidden', !rawMode);
  els.collapseBtn.classList.toggle('hidden', !treeMode);
  const tableBtn = els.modeToggle.querySelector('button[data-mode="table"]');
  if (tableBtn) tableBtn.classList.toggle('hidden', !state.table);
  for (const b of els.modeToggle.querySelectorAll('button')) {
    b.classList.toggle('active', b.dataset.mode === state.mode);
  }
  if (rawMode) renderRaw();
  if (tableMode) renderTable();
}

function setMode(mode) {
  if (mode !== 'tree' && mode !== 'table' && mode !== 'raw') return;
  if (mode === 'table' && !state.table) return;
  if (state.mode === mode) return;
  state.mode = mode;
  updateMetaInfo();
  showModeUI();
  if (mode === 'tree') renderTree();
}

function renderRaw() {
  const doc = state.document;
  if (!doc) return;
  const text = doc.text;
  els.rawPre.textContent =
    text.length > MAX_RAW_CHARS
      ? text.slice(0, MAX_RAW_CHARS) +
        '\n\n… 原文共 ' + text.length + ' 字符，仅显示前 ' + MAX_RAW_CHARS + ' 字符；可点上方「复制 JSON」获取完整内容'
      : text;
  els.rawPre.scrollTop = 0;
}

/* ---------------- 树视图 ---------------- */

function renderTree() {
  const tree = state.tree;
  if (!tree) return;
  const rows = tree.rows;
  const wrap = els.treeWrap;
  els.treeSpacer.style.height = Math.max(1, rows.length * ROW_H) + 'px';
  const maxScroll = Math.max(0, rows.length * ROW_H - wrap.clientHeight);
  if (wrap.scrollTop > maxScroll) wrap.scrollTop = maxScroll;
  renderVisibleRows();
}

function renderVisibleRows() {
  const tree = state.tree;
  if (!tree || state.view !== 'viewer' || state.mode !== 'tree') return;
  const rows = tree.rows;
  const wrap = els.treeWrap;
  const scrollTop = wrap.scrollTop;
  const vh = wrap.clientHeight || 600;
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + vh) / ROW_H) + OVERSCAN);
  const frag = document.createDocumentFragment();
  for (let i = first; i < last; i++) frag.appendChild(buildRow(rows[i], i));
  els.treeRows.replaceChildren(frag);
}

function buildRow(node, rowIndex) {
  const tree = state.tree;
  const q = state.search.query;
  const closing = !!node.closing;
  const row = document.createElement('div');
  row.className = 'row' + (closing ? ' closing' : '');
  row.dataset.row = String(rowIndex);
  row.style.transform = 'translateY(' + rowIndex * ROW_H + 'px)';
  row.title = closing ? '点击折叠 ' + tree.nodePath(node.target) : tree.nodePath(node);

  if (closing) {
    // 展开容器的收尾行：与开括号 / 容器 key 对齐，显示 } 或 ]
    row.style.paddingLeft = 10 + node.depth * 16 + (node.target.parent === null ? 19 : 0) + 'px';
    const brace = document.createElement('span');
    brace.className = 'val-brace';
    brace.textContent = node.type === 'object' ? '}' : ']';
    row.appendChild(brace);
    return row;
  }

  row.style.paddingLeft = 10 + node.depth * 16 + 'px';
  if (node.id === state.selectedNodeId) row.classList.add('selected');
  if (node.id === state.search.currentNodeId) row.classList.add('current-match');

  const container = isContainer(node);

  const toggle = document.createElement('span');
  toggle.className = 'toggle' + (container ? (node.expanded ? ' expanded' : '') : ' empty');
  toggle.textContent = container ? (node.expanded ? '▾' : '▸') : '';
  row.appendChild(toggle);

  if (node.parent !== null) {
    const key = document.createElement('span');
    if (node.parent.type === 'array') {
      key.className = 'key index';
      key.textContent = String(node.key);
    } else {
      key.className = 'key';
      appendHighlighted(key, String(node.key), q);
    }
    row.appendChild(key);
    const colon = document.createElement('span');
    colon.className = 'punct';
    colon.textContent = ': ';
    row.appendChild(colon);
  }

  const val = document.createElement('span');
  if (container) {
    if (node.expanded) {
      val.className = 'val-brace';
      val.textContent = node.type === 'object' ? '{' : '[';
      row.appendChild(val);
    } else {
      // 折叠时直接展示能识别内容的字段（name / id / price 等），不用一个个点开
      const preview = previewNode(node, { maxFields: 3, maxString: 26 });
      if (preview === '{…}' || preview === '[…]') {
        val.className = 'val-brace';
        val.textContent = preview;
        row.appendChild(val);
      } else {
        val.className = 'val-preview';
        appendHighlighted(val, preview, q);
        row.appendChild(val);
      }
      const count = tree.childCount(node);
      const sum = document.createElement('span');
      sum.className = 'summary';
      sum.textContent = node.type === 'object' ? count + ' 个字段' : count + ' 项';
      row.appendChild(sum);
    }
  } else if (node.type === 'string') {
    val.className = 'val-string';
    const s = node.value;
    if (s.length > MAX_STRING_PREVIEW) {
      appendHighlighted(val, JSON.stringify(s.slice(0, MAX_STRING_PREVIEW)) + '…', q);
      row.appendChild(val);
      const note = document.createElement('span');
      note.className = 'trunc-note';
      note.textContent = ' 共 ' + s.length + ' 字符';
      row.appendChild(note);
    } else {
      appendHighlighted(val, JSON.stringify(s), q);
      row.appendChild(val);
    }
  } else {
    val.className = 'val-' + node.type;
    appendHighlighted(val, node.type === 'null' ? 'null' : String(node.value), q);
    row.appendChild(val);
  }
  return row;
}

/* ---------------- 表格视图（对象数组） ---------------- */

function renderTable() {
  const model = state.table;
  if (!model) return;
  const wrap = els.tableWrap;
  const width = Math.max(model.totalWidth, wrap.clientWidth || 0);
  els.tableInner.style.width = width + 'px';

  const headFrag = document.createDocumentFragment();
  const idxHead = document.createElement('div');
  idxHead.className = 'th tidx';
  idxHead.style.width = TABLE_INDEX_W + 'px';
  idxHead.textContent = '#';
  headFrag.appendChild(idxHead);
  for (const col of model.columns) {
    const th = document.createElement('div');
    th.className = 'th';
    th.style.width = col.width + 'px';
    th.textContent = col.name;
    th.title = col.key === null ? '非对象元素的值' : col.name;
    headFrag.appendChild(th);
  }
  els.tableHead.replaceChildren(headFrag);

  els.tableBody.style.height = Math.max(1, model.rowCount * TABLE_ROW_H) + 'px';
  renderTableRows();
}

function renderTableRows() {
  const model = state.table;
  if (!model || state.view !== 'viewer' || state.mode !== 'table') return;
  const wrap = els.tableWrap;
  const headerH = els.tableHead.offsetHeight || 32;
  const scrollTop = wrap.scrollTop;
  const vh = wrap.clientHeight || 600;
  const first = Math.max(0, Math.floor(scrollTop / TABLE_ROW_H) - OVERSCAN);
  const last = Math.min(model.rowCount, Math.ceil((scrollTop + vh - headerH) / TABLE_ROW_H) + OVERSCAN);
  const frag = document.createDocumentFragment();
  for (let i = first; i < last; i++) frag.appendChild(buildTableRow(i));
  els.tableRows.replaceChildren(frag);
}

function buildTableRow(rowIndex) {
  const model = state.table;
  const rawRow = model.array[rowIndex];
  const row = document.createElement('div');
  row.className = 'trow' + (rowIndex === state.tableSelectedRow ? ' selected' : '');
  row.dataset.row = String(rowIndex);
  row.style.transform = 'translateY(' + rowIndex * TABLE_ROW_H + 'px)';

  const idx = document.createElement('div');
  idx.className = 'tcell tidx';
  idx.style.width = TABLE_INDEX_W + 'px';
  idx.textContent = String(rowIndex);
  row.appendChild(idx);

  for (const col of model.columns) {
    const value = tableCellValue(rawRow, col);
    const info = tableCell(value);
    const cell = document.createElement('div');
    cell.className = 'tcell' + (info.className ? ' ' + info.className : '');
    cell.style.width = col.width + 'px';
    cell.textContent = info.text;
    if (info.title) cell.title = info.title;
    row.appendChild(cell);
  }
  return row;
}

/** 表格里双击某一行：切回树视图并展开定位到对应对象 */
function revealTableRowInTree(rowIndex) {
  const model = state.table;
  if (!model || !state.tree) return;
  const path = model.path.concat(rowIndex);
  if (state.mode !== 'tree') {
    state.mode = 'tree';
    updateMetaInfo();
    showModeUI();
  }
  const node = state.tree.expandPath(path);
  if (!node) return;
  state.selectedNodeId = node.id;
  state.search.currentNodeId = null;
  updateSearchUI();
  renderTree();

  const rowIdx = state.tree.rowIndexById.get(node.id);
  if (rowIdx != null) {
    const wrap = els.treeWrap;
    const top = rowIdx * ROW_H;
    const viewH = wrap.clientHeight;
    if (!(top >= wrap.scrollTop && top + ROW_H <= wrap.scrollTop + viewH)) {
      wrap.scrollTop = Math.max(0, top - Math.floor(viewH / 2) + Math.floor(ROW_H / 2));
      renderVisibleRows();
    }
  }
  showToast('已定位到树视图中的对应对象');
}

/* ------------------------------------------------------------------ */
/* 搜索                                                                */
/* ------------------------------------------------------------------ */

function updateSearchUI() {
  const s = state.search;
  const n = s.matches.length;
  if (!s.query) els.searchCount.textContent = '';
  else if (n === 0) els.searchCount.textContent = '0/0';
  else els.searchCount.textContent = s.index + 1 + '/' + n + (s.truncated ? '+' : '');
  els.searchPrev.disabled = n === 0;
  els.searchNext.disabled = n === 0;
}

function clearSearch() {
  state.search = emptySearch();
  updateSearchUI();
  if (state.view === 'viewer' && state.mode === 'tree') renderVisibleRows();
}

function runSearch(q, { jump = true } = {}) {
  searchTimer = 0;
  if (q === '') {
    clearSearch();
    return;
  }
  const doc = state.document;
  if (!doc || !state.tree) return;
  if (state.mode !== 'tree') setMode('tree');

  const res = searchValue(doc.value, q);
  state.search = { query: q, matches: res.matches, truncated: res.truncated, index: -1, currentNodeId: null };
  if (res.matches.length > 0) {
    if (jump) {
      jumpToMatch(0);
    } else {
      state.search.index = 0;
      updateSearchUI();
      renderVisibleRows();
    }
  } else {
    updateSearchUI();
    renderVisibleRows();
  }
}

function jumpToMatch(index) {
  const s = state.search;
  const len = s.matches.length;
  if (!len || !state.tree) return;
  const i = ((index % len) + len) % len;
  s.index = i;
  const node = state.tree.expandPath(s.matches[i]);
  if (!node) {
    s.currentNodeId = null;
    updateSearchUI();
    renderTree();
    return;
  }
  s.currentNodeId = node.id;
  state.selectedNodeId = null;
  updateSearchUI();
  renderTree();

  const rowIdx = state.tree.rowIndexById.get(node.id);
  if (rowIdx == null) return;
  const wrap = els.treeWrap;
  const top = rowIdx * ROW_H;
  const viewH = wrap.clientHeight;
  const visible = top >= wrap.scrollTop && top + ROW_H <= wrap.scrollTop + viewH;
  if (!visible) {
    wrap.scrollTop = Math.max(0, top - Math.floor(viewH / 2) + Math.floor(ROW_H / 2));
    renderVisibleRows();
  }
}

/* ------------------------------------------------------------------ */
/* 历史记录（仅内存，关闭即丢）                                         */
/* ------------------------------------------------------------------ */

function pushHistory(input, doc) {
  const info = documentInfo(doc);
  const entry = {
    id: state.nextHistoryId++,
    at: Date.now(),
    input,
    summary: {
      desc: info.desc,
      bytes: info.bytes,
      merged: doc.synthetic,
      pieces: doc.pieceCount,
      snippet: snippet(doc.text, 110),
    },
  };
  const existing = state.history.findIndex((e) => e.input === input);
  if (existing >= 0) state.history.splice(existing, 1);
  state.history.unshift(entry);
  if (state.history.length > MAX_HISTORY) state.history.length = MAX_HISTORY;
  renderHistory();
}

function formatHistoryTime(at) {
  const d = new Date(at);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const hms = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return hms;
  return d.getMonth() + 1 + '/' + d.getDate() + ' ' + hms;
}

function buildHistoryRow(entry) {
  const row = document.createElement('div');
  row.className = 'hist-row';

  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'hist-item';
  item.title = '点击重新打开';

  const main = document.createElement('div');
  main.className = 'hist-main';
  const title = document.createElement('div');
  title.className = 'hist-title';
  const time = document.createElement('span');
  time.className = 'hist-time';
  time.textContent = formatHistoryTime(entry.at);
  const desc = document.createElement('span');
  desc.className = 'hist-desc';
  const parts = [entry.summary.desc, formatBytes(entry.summary.bytes)];
  if (entry.summary.merged && entry.summary.pieces > 1) parts.push('合并自 ' + entry.summary.pieces + ' 段');
  desc.textContent = parts.join(' · ');
  title.append(time, desc);
  const snip = document.createElement('div');
  snip.className = 'hist-snippet';
  snip.textContent = entry.summary.snippet;
  main.append(title, snip);
  item.appendChild(main);
  item.addEventListener('click', () => loadHistory(entry.id));

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'hist-del';
  del.title = '删除这条记录';
  del.setAttribute('aria-label', '删除这条记录');
  del.textContent = '×';
  del.addEventListener('click', (e) => {
    e.stopPropagation();
    removeHistory(entry.id);
  });

  row.append(item, del);
  return row;
}

function renderHistoryInto(container, withHeader) {
  container.replaceChildren();
  if (withHeader) {
    const head = document.createElement('div');
    head.className = 'popover-head';
    head.textContent = '最近记录（最多 ' + MAX_HISTORY + ' 条，关闭后清空）';
    container.appendChild(head);
  }
  if (state.history.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-hint';
    empty.textContent = '暂无历史记录';
    container.appendChild(empty);
    return;
  }
  for (const entry of state.history) container.appendChild(buildHistoryRow(entry));
}

function renderHistory() {
  els.historyCount.textContent = String(state.history.length);
  renderHistoryInto(els.historyInlineList, false);
  renderHistoryInto(els.historyPop, true);
}

function removeHistory(id) {
  state.history = state.history.filter((e) => e.id !== id);
  renderHistory();
}

function loadHistory(id) {
  const entry = state.history.find((e) => e.id === id);
  if (!entry) return;
  closeHistoryPopover();
  state.draft = entry.input;
  const result = parseInput(entry.input);
  if (result.document) openResult(result, entry.input, { fromHistory: true });
  else showError(result);
}

function closeHistoryPopover() {
  if (!state.historyOpen) return;
  state.historyOpen = false;
  els.historyPop.classList.add('hidden');
}

function toggleHistoryPopover() {
  state.historyOpen = !state.historyOpen;
  els.historyPop.classList.toggle('hidden', !state.historyOpen);
  if (state.historyOpen) renderHistoryInto(els.historyPop, true);
}

/* ------------------------------------------------------------------ */
/* 右键菜单                                                            */
/* ------------------------------------------------------------------ */

function hideContextMenu() {
  if (!els.contextMenu.classList.contains('hidden')) els.contextMenu.classList.add('hidden');
  menuNode = null;
}

function scalarRawText(node) {
  if (node.type === 'string') return node.value;
  if (node.type === 'null') return 'null';
  return String(node.value);
}

function showContextMenu(node, x, y) {
  menuNode = node;
  const tree = state.tree;
  if (!tree) return;
  const items = [];
  if (node.key !== null) {
    items.push({
      label: '复制键名',
      run: () => copyText(String(node.key), '已复制键名'),
    });
  }
  if (!isContainer(node)) {
    items.push({
      label: '复制值',
      run: () => copyText(scalarRawText(node), '已复制值'),
    });
  }
  items.push({
    label: '复制节点 JSON',
    run: () => {
      let text;
      try {
        text = JSON.stringify(node.value, null, 2);
      } catch {
        showToast('序列化失败');
        return;
      }
      copyText(text, '已复制节点 JSON（' + formatBytes(utf8Length(text)) + '）');
    },
  });
  items.push({
    label: '复制路径',
    run: () => copyText(tree.nodePath(node), '已复制路径'),
  });

  els.contextMenu.replaceChildren();
  for (const it of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'menuitem');
    btn.textContent = it.label;
    btn.addEventListener('click', () => {
      hideContextMenu();
      it.run();
    });
    els.contextMenu.appendChild(btn);
  }
  els.contextMenu.classList.remove('hidden');
  const rect = els.contextMenu.getBoundingClientRect();
  const left = Math.max(4, Math.min(x, window.innerWidth - rect.width - 8));
  const top = Math.max(4, Math.min(y, window.innerHeight - rect.height - 8));
  els.contextMenu.style.left = left + 'px';
  els.contextMenu.style.top = top + 'px';
}

/* ------------------------------------------------------------------ */
/* 事件绑定                                                            */
/* ------------------------------------------------------------------ */

function readFile(file) {
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) {
    showToast('文件超过 ' + Math.round(MAX_FILE_BYTES / 1024 / 1024) + ' MB，暂不支持');
    return;
  }
  file
    .text()
    .then((text) => {
      state.draft = text;
      els.pasteInput.value = text;
      parseDraft(text);
    })
    .catch(() => showToast('读取文件失败'));
}

function hasDragContent(e) {
  const types = e.dataTransfer && e.dataTransfer.types;
  if (!types) return false;
  for (const t of types) {
    if (t === 'Files' || t === 'text/plain') return true;
  }
  return false;
}

function bindEvents() {
  // 粘贴页
  els.parseBtn.addEventListener('click', () => parseDraft(els.pasteInput.value));
  els.clearBtn.addEventListener('click', () => {
    els.pasteInput.value = '';
    state.draft = '';
    els.pasteStatus.textContent = '';
    els.pasteInput.focus();
  });
  els.pasteInput.addEventListener('input', () => {
    state.draft = els.pasteInput.value;
    if (els.pasteStatus.textContent) els.pasteStatus.textContent = '';
  });
  els.pasteInput.addEventListener('paste', () => {
    // 等浏览器把粘贴内容写进 textarea 后再解析
    setTimeout(() => {
      if (state.view !== 'paste') return;
      const text = els.pasteInput.value;
      if (text.trim()) parseDraft(text);
    }, 0);
  });
  els.pasteInput.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      parseDraft(els.pasteInput.value);
    }
  });
  els.errorBackBtn.addEventListener('click', showPasteView);
  els.backBtn.addEventListener('click', showPasteView);
  els.brand.addEventListener('click', () => {
    if (state.view !== 'paste') showPasteView();
  });

  // 文件打开 / 拖放
  els.openFileBtn.addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', () => {
    const file = els.fileInput.files && els.fileInput.files[0];
    els.fileInput.value = '';
    readFile(file);
  });
  window.addEventListener('dragenter', (e) => {
    if (!hasDragContent(e)) return;
    e.preventDefault();
    dragDepth++;
    els.dropOverlay.classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => {
    if (!hasDragContent(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasDragContent(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.classList.add('hidden');
  });
  window.addEventListener('drop', (e) => {
    if (!hasDragContent(e)) return;
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.classList.add('hidden');
    const dt = e.dataTransfer;
    if (dt.files && dt.files.length > 0) {
      readFile(dt.files[0]);
      return;
    }
    const text = dt.getData('text/plain');
    if (text) {
      state.draft = text;
      els.pasteInput.value = text;
      parseDraft(text);
    }
  });

  // 顶部工具
  els.searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = els.searchInput.value;
    searchTimer = setTimeout(() => runSearch(q, { jump: true }), SEARCH_DEBOUNCE);
  });
  els.searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (searchTimer) {
        clearTimeout(searchTimer);
        searchTimer = 0;
        runSearch(els.searchInput.value, { jump: true });
        return;
      }
      const n = state.search.matches.length;
      if (n > 0) jumpToMatch(state.search.index + (e.shiftKey ? -1 : 1));
      else runSearch(els.searchInput.value, { jump: true });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (els.searchInput.value) {
        clearTimeout(searchTimer);
        searchTimer = 0;
        els.searchInput.value = '';
        clearSearch();
      } else {
        els.searchInput.blur();
      }
    }
  });
  els.searchPrev.addEventListener('click', () => jumpToMatch(state.search.index - 1));
  els.searchNext.addEventListener('click', () => jumpToMatch(state.search.index + 1));
  els.modeToggle.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mode]');
    if (btn) setMode(btn.dataset.mode);
  });
  els.copyJsonBtn.addEventListener('click', () => {
    const doc = state.document;
    if (!doc) return;
    let text;
    try {
      text = JSON.stringify(doc.value, null, 2);
    } catch {
      showToast('序列化失败');
      return;
    }
    copyText(text, '已复制格式化 JSON（' + formatBytes(utf8Length(text)) + '）');
  });
  els.collapseBtn.addEventListener('click', () => {
    if (!state.tree) return;
    state.tree.collapseAll();
    renderTree();
    els.treeWrap.scrollTop = 0;
    renderVisibleRows();
  });
  els.historyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleHistoryPopover();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.history-wrap')) closeHistoryPopover();
    if (!e.target.closest('#context-menu')) hideContextMenu();
  });

  // 树交互
  els.treeRows.addEventListener('click', (e) => {
    const rowEl = e.target.closest('.row');
    if (!rowEl || !state.tree) return;
    const node = state.tree.rows[Number(rowEl.dataset.row)];
    if (!node) return;
    hideContextMenu();
    if (node.closing) {
      // 点收尾括号行：折叠对应的容器
      state.selectedNodeId = node.target.id;
      state.tree.setExpanded(node.target, false);
      renderTree();
      return;
    }
    if (isContainer(node)) {
      state.selectedNodeId = node.id;
      state.tree.toggle(node);
      renderTree();
    } else {
      state.selectedNodeId = node.id;
      for (const el of els.treeRows.querySelectorAll('.row.selected')) el.classList.remove('selected');
      rowEl.classList.add('selected');
    }
  });
  els.treeRows.addEventListener('contextmenu', (e) => {
    const rowEl = e.target.closest('.row');
    if (!rowEl || !state.tree) return;
    const node = state.tree.rows[Number(rowEl.dataset.row)];
    if (!node) return;
    e.preventDefault();
    showContextMenu(node.closing ? node.target : node, e.clientX, e.clientY);
  });
  els.treeWrap.addEventListener('scroll', () => {
    hideContextMenu();
    if (treeScrollRaf) return;
    treeScrollRaf = requestAnimationFrame(() => {
      treeScrollRaf = 0;
      renderVisibleRows();
    });
  });

  // 表格交互：单击选中，双击切到树视图定位
  els.tableRows.addEventListener('click', (e) => {
    const rowEl = e.target.closest('.trow');
    if (!rowEl) return;
    hideContextMenu();
    const idx = Number(rowEl.dataset.row);
    state.tableSelectedRow = idx;
    for (const el of els.tableRows.querySelectorAll('.trow.selected')) el.classList.remove('selected');
    rowEl.classList.add('selected');
  });
  els.tableRows.addEventListener('dblclick', (e) => {
    const rowEl = e.target.closest('.trow');
    if (!rowEl) return;
    revealTableRowInTree(Number(rowEl.dataset.row));
  });
  els.tableWrap.addEventListener('scroll', () => {
    hideContextMenu();
    if (tableScrollRaf) return;
    tableScrollRaf = requestAnimationFrame(() => {
      tableScrollRaf = 0;
      renderTableRows();
    });
  });

  window.addEventListener('resize', () => {
    if (state.view !== 'viewer') return;
    if (state.mode === 'tree') renderVisibleRows();
    else if (state.mode === 'table') renderTable();
  });
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      if (state.view !== 'viewer') return;
      if (state.mode === 'tree') renderVisibleRows();
      else if (state.mode === 'table') renderTable();
    });
    ro.observe(els.treeWrap);
    ro.observe(els.tableWrap);
  }

  // 全局快捷键
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.historyOpen) closeHistoryPopover();
      hideContextMenu();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f' && state.view === 'viewer') {
      e.preventDefault();
      els.searchInput.focus();
      els.searchInput.select();
    }
  });
}

/* ------------------------------------------------------------------ */
/* 桌面外壳适配：macOS 原生红绿灯叠在顶栏上；Windows 用自定义窗口按钮      */
/* ------------------------------------------------------------------ */

function detectPlatform() {
  const ua = navigator.userAgent || '';
  const plat = navigator.platform || '';
  const uaDataPlat = navigator.userAgentData && navigator.userAgentData.platform ? navigator.userAgentData.platform : '';
  const all = plat + ' ' + uaDataPlat + ' ' + ua;
  if (/Windows|Win32|Win64/i.test(all)) return 'windows';
  if (/Mac/i.test(all)) return 'mac';
  return 'other';
}

function setupDesktopChrome() {
  const platform = detectPlatform();
  const tauri = window.__TAURI__;
  const isTauri = !!(tauri && tauri.window && typeof tauri.window.getCurrentWindow === 'function');
  document.documentElement.dataset.platform = platform;
  document.documentElement.dataset.env = isTauri ? 'tauri' : 'web';

  // Windows 自定义标题栏按钮：最小化 / 最大化还原 / 关闭
  if (isTauri && platform === 'windows') {
    // 顶栏换行变高时，让窗口按钮列同步铺满顶栏高度
    const controls = document.getElementById('win-controls');
    const topbar = document.getElementById('topbar');
    const syncWinControls = () => {
      if (controls && topbar) controls.style.height = topbar.offsetHeight + 'px';
    };
    syncWinControls();
    window.addEventListener('resize', syncWinControls);
    if (typeof ResizeObserver !== 'undefined' && topbar) {
      new ResizeObserver(syncWinControls).observe(topbar);
    }

    let appWindow = null;
    try {
      appWindow = tauri.window.getCurrentWindow();
    } catch {
      appWindow = null;
    }
    if (appWindow) {
      const bindWinBtn = (id, run) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        btn.addEventListener('click', () => {
          try {
            Promise.resolve(run()).catch(() => {});
          } catch {
            // 忽略窗口操作异常，避免影响页面
          }
        });
      };
      bindWinBtn('win-min', () => appWindow.minimize());
      bindWinBtn('win-max', () => appWindow.toggleMaximize());
      bindWinBtn('win-close', () => appWindow.close());
    }
  }
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

function init() {
  setupDesktopChrome();
  if (detectPlatform() !== 'mac') {
    const kbd = els.parseBtn.querySelector('kbd');
    if (kbd) kbd.textContent = 'Ctrl+↵';
  }
  bindEvents();
  renderHistory();
  setView('paste');
  document.body.dataset.ready = '1';
  requestAnimationFrame(() => els.pasteInput.focus());
}

init();
