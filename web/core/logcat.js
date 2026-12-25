import { BUILTIN_RULES } from './rules.js';

/** 明显不属于日志正文的分隔行（Studio / logcat 导出的区间标题等），直接跳过。 */
function isSeparatorLine(line) {
  return /^\s*-{4,}/.test(line) || /^-{2,}\s*(beginning of|PROCESS STARTED|PROCESS ENDED|CPU usage)/i.test(line);
}

/**
 * 用规则集匹配单行前缀。
 * @returns {{rule: object, meta: Record<string,string>, key: string, base: string, wsLen: number} | null}
 */
export function matchLinePrefix(line, rules = BUILTIN_RULES) {
  for (const rule of rules) {
    if (!rule || !(rule.re instanceof RegExp)) continue;
    let m;
    try {
      m = rule.re.exec(line);
    } catch {
      continue;
    }
    if (!m) continue;

    const groups = m.groups || {};
    const meta = {};
    const keyParts = [rule.id];
    for (const name of Object.keys(groups)) {
      if (name === 'ws') continue;
      const v = groups[name];
      if (v === undefined) continue;
      meta[name] = v;
      keyParts.push(name + '=' + v);
    }
    const ws = groups.ws || '';
    return {
      rule,
      meta,
      key: keyParts.join('\u0001'),
      base: line.slice(m[0].length),
      wsLen: ws.length,
    };
  }
  return null;
}

/**
 * 把粘贴进来的原始文本（logcat 或纯 JSON）清理成若干条「逻辑消息」。
 *
 * - 带前缀的行按 (规则, 时间, tag, pid, 级别...) 归为同一条消息；
 *   同一条消息被 logcat 截断出的多个分片按原顺序无分隔拼接；
 * - 中间混入的其他 tag / 其他时间的日志会归到各自的消息里，不会污染 JSON；
 * - 不带前缀的行（首行前缀丢失、消息内换行、或纯 JSON 粘贴）作为续行并入当前消息；
 * - 同一毫秒同一 tag 的两条独立日志会被归进同一组，后续靠括号配对拆分。
 *
 * @returns {{key:string, ruleId:string|null, meta:Record<string,string>, text:string, prefixed:boolean}[]}
 */
export function cleanLogcat(input, rules = BUILTIN_RULES) {
  const src = String(input == null ? '' : input)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');

  const lines = src.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();

  const groups = [];
  const byKey = new Map();
  let current = null;
  let pendingOrphans = [];

  for (const line of lines) {
    if (isSeparatorLine(line)) continue;

    const pm = matchLinePrefix(line, rules);
    if (!pm) {
      // 空行对拼接无影响，直接忽略（JSON 字符串里不允许裸换行）
      if (line.length === 0) continue;
      const chunk = { base: line, wsLen: 0, prefixed: false };
      if (current) current.chunks.push(chunk);
      else pendingOrphans.push(chunk);
      continue;
    }

    let group = byKey.get(pm.key);
    if (!group) {
      group = { key: pm.key, ruleId: pm.rule.id, meta: pm.meta, chunks: [] };
      if (pendingOrphans.length) {
        // 粘贴窗口开头丢了前缀的首行，归入后面紧跟着的第一条消息
        group.chunks.push(...pendingOrphans);
        pendingOrphans = [];
      }
      groups.push(group);
      byKey.set(pm.key, group);
    }
    current = group;
    group.chunks.push({ base: pm.base, wsLen: pm.wsLen, prefixed: true });
  }

  if (pendingOrphans.length) {
    // 完全没有带前缀的行：当作纯文本 / 纯 JSON
    groups.push({ key: 'raw', ruleId: null, meta: {}, chunks: pendingOrphans });
  }

  return groups.map((g) => {
    let delimiter = Infinity;
    for (const c of g.chunks) {
      if (c.prefixed && c.wsLen < delimiter) delimiter = c.wsLen;
    }
    if (!Number.isFinite(delimiter)) delimiter = 0;

    let text = '';
    for (const c of g.chunks) {
      if (c.prefixed) text += ' '.repeat(Math.max(0, c.wsLen - delimiter)) + c.base;
      else text += c.base;
    }
    return {
      key: g.key,
      ruleId: g.ruleId,
      meta: g.meta,
      text,
      prefixed: g.chunks.some((c) => c.prefixed),
    };
  });
}
