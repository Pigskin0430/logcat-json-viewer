import test from 'node:test';
import assert from 'node:assert/strict';

import { cleanLogcat, matchLinePrefix } from '../web/core/logcat.js';
import { parseInput, extractJsonFromText, utf8Length, formatBytes } from '../web/core/json.js';
import { BUILTIN_RULES } from '../web/core/rules.js';

const STUDIO_PREFIX = '14:11:10.309 DemoTag  com.example.demo       I  ';

// 测试用的中性示例数据（不包含任何真实业务信息）
function makeSample() {
  return {
    code: 12000,
    data: {
      items: [
        {
          flag: false,
          category: 'demo',
          count: 4930,
          desc: '示例描述 A',
          extra: {
            image: 'https://cdn.example.com/images/a.png',
            note: '示例说明',
            link: 'https://example.com/item?id=101',
          },
          id: 101,
          tags: ['alpha', 'beta'],
          name: '示例项目A',
          price: 7222,
          nested: {
            enabled: true,
            raw: '[{"count":1,"id":965,"type":"demo"}]',
            expire: 1810807629,
            level: 3,
          },
          tag: '',
        },
        {
          flag: false,
          category: 'demo',
          count: 7,
          desc: '含 多 个  空格 和中文',
          extra: { image: 'https://cdn.example.com/images/b.png', note: '说明 B', link: '' },
          id: 102,
          tags: [],
          name: 'has  multiple   spaces and "quotes" and \\ backslash',
          price: 1888,
          tag: '',
        },
        {
          flag: true,
          category: 'other',
          count: 346,
          desc: '示例描述 C',
          id: 103,
          tags: ['gamma'],
          name: '示例项目C',
          price: 88,
          nested: { enabled: false, level: 1 },
          tag: 'https://cdn.example.com/tags/c.png',
        },
      ],
    },
    message: '',
  };
}

function chunkWithPrefix(text, size, { prefix = STUDIO_PREFIX, firstBare = true } = {}) {
  const lines = [];
  for (let i = 0, n = 0; i < text.length; i += size, n++) {
    const chunk = text.slice(i, i + size);
    lines.push(n === 0 && firstBare ? chunk : prefix + chunk);
  }
  return lines.join('\n');
}

test('studio 列格式：任意切点都能无分隔拼回并解析（含字符串内空格、转义、Unicode）', () => {
  const sample = makeSample();
  const json = JSON.stringify(sample);
  // 遍历各种切分长度，覆盖切在 key、URL、转义、字符串内空格、中文上的情况
  for (let size = 7; size <= 160; size++) {
    const log = chunkWithPrefix(json, size);
    const groups = cleanLogcat(log);
    assert.equal(groups.length, 1, 'size=' + size);
    assert.equal(groups[0].text, json, 'size=' + size);

    const result = parseInput(log);
    assert.ok(result.document && !result.document.synthetic, 'size=' + size);
    assert.deepEqual(result.document.value, sample, 'size=' + size);
  }
});

test('专门切在字符串内多个空格处也不丢空格', () => {
  const json = '{"a":"hello   world","b":1}';
  // 切在 "world" 前：第二片不以空格开头
  const cutA = json.indexOf('world');
  const groupsA = cleanLogcat(
    [STUDIO_PREFIX + json.slice(0, cutA), STUDIO_PREFIX + json.slice(cutA)].join('\n'),
  );
  assert.equal(groupsA[0].text, json);

  // 切在 3 个空格前：第二片以正文空格开头（前缀 2 个空格 + 正文 3 个空格）
  const cutB = json.indexOf('   ');
  const groupsB = cleanLogcat(
    [STUDIO_PREFIX + json.slice(0, cutB), STUDIO_PREFIX + json.slice(cutB)].join('\n'),
  );
  assert.equal(groupsB[0].text, json);
});

test('threadtime 格式', () => {
  const json = JSON.stringify(makeSample());
  const lines = [];
  for (let i = 0; i < json.length; i += 97) {
    lines.push('11-20 14:11:10.309  1234  5678 I DemoTag: ' + json.slice(i, i + 97));
  }
  const res = parseInput(lines.join('\n'));
  assert.ok(res.document && !res.document.synthetic);
  assert.deepEqual(res.document.value, makeSample());
});

test('带年份 threadtime 格式', () => {
  const json = '{"a":[1,2,3],"b":"x"}';
  const log = [
    '2024-11-20 14:11:10.309  1234  5678 D MyTag: ' + json.slice(0, 10),
    '2024-11-20 14:11:10.309  1234  5678 D MyTag: ' + json.slice(10),
  ].join('\n');
  const res = parseInput(log);
  assert.ok(res.document && !res.document.synthetic);
  assert.deepEqual(res.document.value, { a: [1, 2, 3], b: 'x' });
});

test('studio 导出格式', () => {
  const json = '{"code":0,"data":{"list":[1,2]}}';
  const log = [
    '2024-11-20 14:11:10.309  1234-5678/com.example.demo I/DemoTag: ' + json.slice(0, 20),
    '2024-11-20 14:11:10.309  1234-5678/com.example.demo I/DemoTag: ' + json.slice(20),
  ].join('\n');
  const res = parseInput(log);
  assert.ok(res.document && !res.document.synthetic);
  assert.deepEqual(res.document.value, JSON.parse(json));
});

test('brief 格式', () => {
  const json = '{"ok":true}';
  const log = [
    'D/MyTag( 1234): ' + json.slice(0, 5),
    'D/MyTag( 1234): ' + json.slice(5),
  ].join('\n');
  const res = parseInput(log);
  assert.ok(res.document && !res.document.synthetic);
  assert.deepEqual(res.document.value, { ok: true });
});

test('纯 JSON 粘贴（无前缀）', () => {
  const obj = makeSample();
  for (const text of [JSON.stringify(obj), JSON.stringify(obj, null, 2), '  ' + JSON.stringify(obj) + '\n']) {
    const res = parseInput(text);
    assert.ok(res.document && !res.document.synthetic);
    assert.deepEqual(res.document.value, obj);
  }
});

test('前后有非 JSON 日志、混入其他 tag 不会污染 JSON；多段 JSON 合并成一个数组文档', () => {
  const sample = { code: 12000, message: 'ok' };
  const json = JSON.stringify(sample);
  const lines = [
    '14:11:10.309 SomeOtherTag  com.example.demo       D  start request id=123',
    '14:11:10.309 DemoTag  com.example.demo       I  ' + json.slice(0, 12),
    '14:11:10.309 SomeOtherTag  com.example.demo       W  some warning {"unrelated":true}',
    '14:11:10.309 DemoTag  com.example.demo       I  ' + json.slice(12),
    '14:11:10.310 SomeOtherTag  com.example.demo       D  done',
  ];
  const res = parseInput(lines.join('\n'));
  assert.ok(res.document);
  assert.equal(res.document.synthetic, true);
  assert.equal(res.document.pieceCount, 2);
  assert.ok(Array.isArray(res.document.value));
  const main = res.pieces.find((p) => p.value && p.value.code === 12000);
  assert.ok(main, '主 JSON 应被还原');
  assert.deepEqual(main.value, sample);
  const other = res.pieces.find((p) => p.value && p.value.unrelated === true);
  assert.ok(other, '其他 tag 的完整 JSON 也保留');
  assert.equal(res.document.value.length, 2);
});

test('其他 tag 的普通日志插入 JSON 分片之间（非 JSON）不影响结果', () => {
  const json = JSON.stringify(makeSample());
  const lines = [
    STUDIO_PREFIX + json.slice(0, 50),
    '14:11:10.309 OtherTag  com.example.demo       W  plain warning line',
    STUDIO_PREFIX + json.slice(50),
  ];
  const res = parseInput(lines.join('\n'));
  assert.ok(res.document && !res.document.synthetic);
  assert.deepEqual(res.document.value, makeSample());
});

test('同一毫秒同 tag 的两条 JSON 拼在一起：合并成一个数组文档，不拆成多个候选', () => {
  const log = [
    STUDIO_PREFIX + '{"a":1}',
    STUDIO_PREFIX + '{"b":[2,3]}',
  ].join('\n');
  const res = parseInput(log);
  assert.equal(res.document.synthetic, true);
  assert.equal(res.document.pieceCount, 2);
  assert.deepEqual(res.document.value, [{ a: 1 }, { b: [2, 3] }]);
  assert.equal(res.pieces.length, 2);
});

test('不同时间戳的两条日志合并为一个数组文档，顺序保持不变', () => {
  const log = [
    '14:11:10.309 Tag  com.example.demo       I  {"first":1}',
    '14:11:10.310 Tag  com.example.demo       I  {"second":2}',
  ].join('\n');
  const res = parseInput(log);
  assert.equal(res.document.synthetic, true);
  assert.deepEqual(res.document.value, [{ first: 1 }, { second: 2 }]);
});

test('只粘贴了数组中间的一段对象流：合并成数组，不拆成一个个对象', () => {
  const objs = [
    { id: 1, name: '示例项目A', price: 10 },
    { id: 2, name: '示例项目B', price: 20 },
    { id: 3, name: '示例项目C', price: 30 },
  ];
  const stream = objs.map((o) => JSON.stringify(o)).join(',');
  const jsonLog = STUDIO_PREFIX + stream;
  const res = parseInput(jsonLog);
  assert.ok(res.document);
  assert.equal(res.document.synthetic, true);
  assert.equal(res.document.pieceCount, 3);
  assert.deepEqual(res.document.value, objs);
  assert.equal(res.document.text, '[' + stream + ']');
});

test('切在对象中间的残片：完整对象合并展示，残缺部分忽略', () => {
  const full = JSON.stringify({ id: 2, name: '示例项目B', price: 20 });
  // 开头是上一个对象被截掉的尾巴，结尾是下一个对象被截断的开头
  const fragment = '"tag":""},' + JSON.stringify({ id: 1, name: '示例项目A', price: 10 }) + ',' + full + ',{"id":3,"name":"示例';
  const res = parseInput(STUDIO_PREFIX + fragment);
  assert.ok(res.document);
  assert.equal(res.document.synthetic, true);
  assert.deepEqual(res.document.value, [
    { id: 1, name: '示例项目A', price: 10 },
    { id: 2, name: '示例项目B', price: 20 },
  ]);
});

test('外层 JSON 语法损坏时不会把里面的完整子对象挖出来当结果', () => {
  const broken = '{"code":12000,"data":{"items":[{"id":1,"name":"a"},{"id":2,"name":"b"}],}}';
  const res = parseInput(STUDIO_PREFIX + broken);
  assert.equal(res.document, null);
  assert.equal(res.pieces.length, 0);
  assert.match(res.message, /JSON|token|Unexpected|error/i);
});

test('一个完整 JSON 后跟另一个独立 JSON：合并成数组文档（单份时不算合并）', () => {
  const res = parseInput('{"a":1} {"b":2}');
  assert.equal(res.document.synthetic, true);
  assert.deepEqual(res.document.value, [{ a: 1 }, { b: 2 }]);

  const single = parseInput('{"a":1}');
  assert.equal(single.document.synthetic, false);
  assert.equal(single.document.pieceCount, 1);
});

test('截断的 JSON：不返回半个结果，报括号未闭合', () => {
  const json = JSON.stringify(makeSample());
  const log = chunkWithPrefix(json.slice(0, Math.floor(json.length * 0.6)), 200);
  const res = parseInput(log);
  assert.equal(res.document, null);
  assert.match(res.message, /未闭合|不完整/);
  assert.ok(res.diagnostics.length > 0);
  assert.ok(res.diagnostics[0].group.text.startsWith('{"code":12000'));
});

test('语法错误的 JSON 给出语法错误信息', () => {
  const res = parseInput('{"a":1,}');
  assert.equal(res.document, null);
  assert.match(res.message, /JSON|token|Unexpected|error/i);
});

test('非 JSON 日志给出明确提示', () => {
  const res = parseInput('14:11:10.309 Tag  com.example.demo       I  hello world');
  assert.equal(res.document, null);
  assert.match(res.message, /没有找到 JSON/);
});

test('CRLF、BOM、分隔行', () => {
  const json = '{"a":1,"b":"中文"}';
  const log = '\uFEFF--------- beginning of main\r\n' + chunkWithPrefix(json, 5).replace(/\n/g, '\r\n') + '\r\n--------- beginning of system\r\n';
  const res = parseInput(log);
  assert.ok(res.document && !res.document.synthetic);
  assert.deepEqual(res.document.value, { a: 1, b: '中文' });
});

test('自动剥离前后残留的无前缀杂文字', () => {
  const res = parseInput('prefix text {"a":1} trailing text');
  assert.ok(res.document && !res.document.synthetic);
  assert.deepEqual(res.document.value, { a: 1 });
});

test('字符串里的括号与转义不影响配对', () => {
  const obj = { s: 'a } b ] " } \\ }', arr: [{ x: '}' }, [1, 2, ']']] };
  const text = 'junk ' + JSON.stringify(obj) + ' tail';
  const { candidates } = extractJsonFromText(text);
  assert.equal(candidates.length, 1);
  assert.deepEqual(candidates[0].value, obj);
});

test('后续可补充自定义规则', () => {
  const customRule = {
    id: 'my-rule',
    name: '自定义 [TAG] 前缀',
    re: /^\[(?<tag>[^\]]+)\](?<ws>[ \t]*)/,
  };
  const log = ['[HTTP] {"code":0,', '[HTTP] "data":[1,2,3]}'].join('\n');
  const res = parseInput(log, { rules: [customRule] });
  assert.ok(res.document && !res.document.synthetic);
  assert.deepEqual(res.document.value, { code: 0, data: [1, 2, 3] });
  assert.equal(res.pieces[0].meta.tag, 'HTTP');
});

test('内置规则逐条可匹配（按顺序命中）', () => {
  const cases = [
    ['studio-columns', STUDIO_PREFIX + '{"a":1}'],
    ['threadtime', '11-20 14:11:10.309  1234  5678 I Tag: {"a":1}'],
    ['threadtime-year', '2024-11-20 14:11:10.309  1234  5678 I Tag: {"a":1}'],
    ['studio-export', '2024-11-20 14:11:10.309  1234-5678/com.x I/Tag: {"a":1}'],
    ['brief', 'I/Tag( 1234): {"a":1}'],
  ];
  for (const [id, line] of cases) {
    const m = matchLinePrefix(line);
    assert.ok(m, id);
    assert.equal(m.rule.id, id);
    assert.equal(m.base, '{"a":1}');
  }
  // 不同规则顺序：更具体的规则排在前面，避免被宽泛规则抢先匹配
  assert.ok(BUILTIN_RULES.some((r) => r.id === 'studio-columns'));
});

test('utf8Length / formatBytes', () => {
  assert.equal(utf8Length('abc'), 3);
  assert.equal(utf8Length('中文'), 6);
  assert.equal(utf8Length('😀'), 4);
  assert.equal(formatBytes(500), '500 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.00 MB');
});
