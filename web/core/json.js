import { BUILTIN_RULES } from './rules.js';
import { cleanLogcat } from './logcat.js';

const MAX_SCAN_WORK_FACTOR = 10;
const MIN_SCAN_WORK = 4_000_000;
const TRIM_RE = /^[\s\u0000]+|[\s\u0000]+$/g;

/**
 * 从一段已去前缀的文本里找出所有合法 JSON（根必须是对象或数组）。
 * 括号配对时识别字符串与转义，所以字符串里的 { } [ ] 不会干扰。
 *
 * @returns {{candidates: {text:string, value:any, start:number, end:number}[], errors: {kind:string, message:string}[]}}
 */
export function extractJsonFromText(text) {
  const candidates = [];
  const errors = [];
  if (typeof text !== 'string' || text.length === 0) return { candidates, errors };

  const n = text.length;
  const trimmed = text.replace(TRIM_RE, '');
  if (trimmed.length === 0) {
    errors.push({ kind: 'empty', message: '内容为空' });
    return { candidates, errors };
  }

  // 快速路径：整段就是一个 JSON
  if (trimmed[0] === '{' || trimmed[0] === '[') {
    try {
      const value = JSON.parse(trimmed);
      const start = text.indexOf(trimmed[0]);
      candidates.push({ text: trimmed, value, start, end: start + trimmed.length });
      return { candidates, errors };
    } catch {
      // 继续走扫描路径，可能前后还有别的日志文字，或存在多段 JSON
    }
  }

  let i = 0;
  let work = 0;
  const maxWork = Math.max(MIN_SCAN_WORK, n * MAX_SCAN_WORK_FACTOR);
  let foundBrace = false;

  while (i < n) {
    const ch = text[i];
    if (ch !== '{' && ch !== '[') {
      i++;
      continue;
    }
    foundBrace = true;
    const start = i;
    let j = i + 1;
    let depth = 0;
    let inStr = false;
    let esc = false;
    let closed = false;
    let aborted = false;

    for (; j < n; j++) {
      if (++work > maxWork) {
        aborted = true;
        break;
      }
      const c = text.charCodeAt(j);
      if (inStr) {
        if (esc) esc = false;
        else if (c === 92) esc = true; // \
        else if (c === 34) inStr = false; // "
      } else if (c === 34) {
        inStr = true;
      } else if (c === 123 || c === 91) {
        depth++;
      } else if (c === 125 || c === 93) {
        if (depth === 0) {
          closed = true;
          break;
        }
        depth--;
      }
    }

    if (aborted) {
      errors.push({ kind: 'incomplete', message: '内容过长或 JSON 不完整，扫描已中止' });
      break;
    }
    if (!closed) {
      errors.push({ kind: 'incomplete', message: 'JSON 括号未闭合（日志可能被截断）' });
      break;
    }

    const sub = text.slice(start, j + 1);
    try {
      const value = JSON.parse(sub);
      candidates.push({ text: sub, value, start, end: j + 1 });
      i = j + 1;
    } catch (err) {
      // 整个括号块语法非法：记录错误并跳过整块，不再往里面挖嵌套对象当独立候选，
      // 避免一个损坏的 JSON 被拆成一堆零散对象。
      errors.push({ kind: 'syntax', message: normalizeParseError(err) });
      i = j + 1;
    }
  }

  if (candidates.length === 0 && errors.length === 0 && !foundBrace) {
    errors.push({ kind: 'not-found', message: '没有找到 JSON 对象或数组（JSON 根必须是 { 或 [）' });
  }
  return { candidates, errors };
}

function normalizeParseError(err) {
  let msg = err && err.message ? String(err.message) : 'JSON 语法错误';
  // V8 的报错里带上下文片段，截短一点便于展示
  msg = msg.replace(/\s+/g, ' ').trim();
  if (msg.length > 240) msg = msg.slice(0, 240) + '…';
  return msg;
}

/**
 * 完整解析入口：清理 logcat → 归组重组 → 提取 JSON → 合并成单一文档。
 *
 * 一次粘贴只产出「一个」查看文档（document），不再把同一段日志拆成多个候选标签页：
 * - 只有一段 JSON：原样作为文档；
 * - 有多段顶层 JSON（例如只粘贴了数组中间的一段对象流 `{...},{...}`，或一次粘贴了多条日志）：
 *   合并成一个数组文档（synthetic = true, pieceCount = 段数）。
 *   这样用户看到的是完整的一整份数据，而不是一个个需要切换的对象。
 *
 * @returns {{
 *   document: {value:any, text:string, synthetic:boolean, pieceCount:number, meta:object|null, ruleId:string|null} | null,
 *   pieces: object[],
 *   diagnostics: object[],
 *   message: string
 * }}
 */
export function parseInput(input, options = {}) {
  const rules = options.rules || BUILTIN_RULES;
  const groups = cleanLogcat(input, rules);
  const pieces = [];
  const diagnostics = [];

  for (const group of groups) {
    const { candidates: found, errors } = extractJsonFromText(group.text);
    if (found.length) {
      for (const c of found) pieces.push({ ...c, meta: group.meta, ruleId: group.ruleId });
    } else {
      diagnostics.push({ group, errors });
    }
  }

  if (pieces.length === 0) {
    let message = '没有可解析的内容';
    if (groups.length > 0) {
      const first = diagnostics[0];
      const err = first && first.errors && first.errors[0];
      message = err ? err.message : '没有找到合法 JSON';
    }
    return { document: null, pieces: [], diagnostics, message };
  }

  let document;
  if (pieces.length === 1) {
    const p = pieces[0];
    document = {
      value: p.value,
      text: p.text,
      synthetic: false,
      pieceCount: 1,
      meta: p.meta,
      ruleId: p.ruleId,
    };
  } else {
    document = {
      value: pieces.map((p) => p.value),
      text: '[' + pieces.map((p) => p.text).join(',') + ']',
      synthetic: true,
      pieceCount: pieces.length,
      meta: null,
      ruleId: null,
    };
  }

  return { document, pieces, diagnostics, message: '' };
}

export function utf8Length(str) {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

export function formatBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  return (n / 1048576).toFixed(2) + ' MB';
}

export function describeRoot(value) {
  if (Array.isArray(value)) return '数组 · ' + value.length + ' 项';
  if (value && typeof value === 'object') return '对象 · ' + Object.keys(value).length + ' 个字段';
  return 'JSON';
}

/** 历史列表里用的一行摘要 */
export function snippet(text, max = 90) {
  const s = String(text).replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) + '…' : s;
}
