import { previewValue } from './tree.js';

// 表格列顺序：把能一眼识别对象的字段提到前面（name / id / price ...），其余按原始顺序
const COLUMN_PRIORITY = ['name', 'title', 'id', 'price', 'count', 'cat', 'type', 'code', 'desc', 'description', 'status', 'label', 'key', 'message'];
const MAX_SAMPLE_ROWS = 300;
const MAX_FULL_SCAN = 5000;
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function labelForPath(rootValue, path) {
  let label = '$';
  let cur = rootValue;
  for (const ord of path) {
    if (Array.isArray(cur)) {
      label += '[' + ord + ']';
      cur = cur[ord];
    } else if (cur && typeof cur === 'object') {
      const key = Object.keys(cur)[ord];
      label += IDENT_RE.test(key) ? '.' + key : '[' + JSON.stringify(key) + ']';
      cur = cur[key];
    }
  }
  return label;
}

/**
 * 在当前文档里寻找最适合用表格展示的「对象数组」：
 * - 根就是数组：直接用根；
 * - 根是对象：在根及其直接子对象（最多两层）里找对象占比/数量最多的数组，例如 $.data.props。
 *
 * @returns {{array:any[], path:number[], label:string, preferred:boolean} | null}
 */
export function findTableSource(rootValue) {
  let best = null;
  let bestEst = -1;

  function consider(arr, path) {
    if (!Array.isArray(arr) || arr.length === 0) return;
    const n = Math.min(arr.length, MAX_SAMPLE_ROWS);
    let objects = 0;
    for (let i = 0; i < n; i++) if (isPlainObject(arr[i])) objects++;
    if (objects === 0) return;
    const est = arr.length * (objects / n);
    if (est > bestEst) {
      bestEst = est;
      best = { array: arr, path };
    }
  }

  if (Array.isArray(rootValue)) {
    consider(rootValue, []);
  } else if (isPlainObject(rootValue)) {
    const keys = Object.keys(rootValue);
    for (let i = 0; i < keys.length; i++) {
      const v1 = rootValue[keys[i]];
      if (Array.isArray(v1)) {
        consider(v1, [i]);
      } else if (isPlainObject(v1)) {
        const keys2 = Object.keys(v1);
        for (let j = 0; j < keys2.length; j++) {
          const v2 = v1[keys2[j]];
          if (Array.isArray(v2)) consider(v2, [i, j]);
        }
      }
    }
  }

  if (!best) return null;
  const label = labelForPath(rootValue, best.path);
  // 根就是对象数组，或有 5 条以上对象记录时，默认用表格展示
  const preferred = best.path.length === 0 ? best.array.length >= 2 : bestEst >= 5;
  return { array: best.array, path: best.path, label, preferred };
}

/** 估算一个字符在 12.5px 等宽字体下的显示宽度（中文/全角约为 ASCII 的 1.8 倍） */
function charPx(ch) {
  const cp = ch.codePointAt(0);
  return cp > 0x2e80 ? 13 : 7.4;
}

function textPx(s, maxChars = 48) {
  let px = 0;
  let n = 0;
  for (const ch of s) {
    if (++n > maxChars) break;
    px += charPx(ch);
  }
  return px;
}

/**
 * 表格单元格展示内容。
 * @returns {{text:string, className:string, title:string}}
 */
export function tableCell(value) {
  if (value === undefined) return { text: '', className: 'tcell-empty', title: '' };
  if (value === null) return { text: 'null', className: 'val-null', title: 'null' };
  const t = typeof value;
  if (t === 'string') {
    const text = value.replace(/\s+/g, ' ');
    return { text, className: '', title: text.length > 400 ? text.slice(0, 400) + '…' : text };
  }
  if (t === 'number' || t === 'boolean') {
    const text = String(value);
    return { text, className: 'val-' + t, title: text };
  }
  // 嵌套对象 / 数组：折叠成一行紧凑预览
  const text = previewValue(value, { maxFields: 2, maxString: 20, maxItems: 3 });
  let title;
  try {
    title = JSON.stringify(value);
  } catch {
    title = text;
  }
  if (title && title.length > 400) title = title.slice(0, 400) + '…';
  return { text, className: 'val-preview', title: title || text };
}

/**
 * 生成表格模型（列、列宽、行数），行数据本身不复制，渲染时按需读取。
 */
export function buildTableModel(source) {
  const arr = source.array;
  const sample = Math.min(arr.length, MAX_SAMPLE_ROWS);
  const seen = new Set();
  const rawKeys = [];
  let hasNonObject = false;

  function scanRow(v) {
    if (isPlainObject(v)) {
      for (const k of Object.keys(v)) {
        if (!seen.has(k)) {
          seen.add(k);
          rawKeys.push(k);
        }
      }
    } else {
      hasNonObject = true;
    }
  }

  for (let i = 0; i < sample; i++) scanRow(arr[i]);
  if (arr.length > sample && arr.length <= MAX_FULL_SCAN) {
    for (let i = sample; i < arr.length; i++) scanRow(arr[i]);
  }

  // 优先级字段提前，其余保持首次出现顺序
  const ordered = [];
  for (const p of COLUMN_PRIORITY) {
    for (const k of rawKeys) {
      if (k.toLowerCase() === p && !ordered.includes(k)) ordered.push(k);
    }
  }
  for (const k of rawKeys) {
    if (!ordered.includes(k)) ordered.push(k);
  }

  const rawColumns = [];
  if (hasNonObject) rawColumns.push({ key: null, name: '值' });
  for (const k of ordered) rawColumns.push({ key: k, name: k });

  const columns = rawColumns.map((col) => {
    let maxPx = textPx(col.name);
    for (let i = 0; i < sample; i++) {
      const row = arr[i];
      let v;
      if (col.key === null) {
        if (isPlainObject(row)) continue;
        v = row;
      } else {
        if (!isPlainObject(row)) continue;
        v = row[col.key];
      }
      if (v === undefined) continue;
      const text = tableCell(v).text;
      if (text) maxPx = Math.max(maxPx, textPx(text));
    }
    const width = Math.max(64, Math.min(320, Math.round(maxPx + 24)));
    return { key: col.key, name: col.name, width };
  });

  return {
    array: arr,
    path: source.path,
    label: source.label,
    preferred: source.preferred,
    columns,
    rowCount: arr.length,
    totalWidth: 52 + columns.reduce((s, c) => s + c.width, 0),
  };
}

/** 取一行里某一列的值（列 key 为 null 时表示「值」列，用于非对象元素） */
export function tableCellValue(row, column) {
  if (column.key === null) return isPlainObject(row) ? undefined : row;
  return isPlainObject(row) ? row[column.key] : undefined;
}
