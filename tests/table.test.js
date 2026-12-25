import test from 'node:test';
import assert from 'node:assert/strict';

import { findTableSource, buildTableModel, tableCell, tableCellValue } from '../web/core/table.js';

// 中性示例数据：字段故意不按优先级顺序出现，用来验证表格列排序
function makeItem(i, extra = {}) {
  return {
    flag: false,
    cat: i % 3 === 0 ? 0 : 9,
    count: i + 1,
    desc: '示例描述 ' + i,
    extra: { image: 'https://cdn.example.com/images/' + i + '.png', note: '说明' },
    image: 'https://cdn.example.com/covers/' + i + '.png',
    id: 1000 + i,
    enabled: i % 2 === 0,
    ratio: 0,
    name: '项目-' + i,
    price: 100 + i,
    detail: { enabled: true, raw: '[{"id":1,"type":"demo"}]' },
    tag: '',
    ...extra,
  };
}

test('findTableSource：找到 $.data.items 并按行数判断默认用表格', () => {
  const doc = { code: 12000, data: { items: Array.from({ length: 80 }, (_, i) => makeItem(i)) }, message: '' };
  const src = findTableSource(doc);
  assert.ok(src);
  assert.equal(src.label, '$.data.items');
  assert.deepEqual(src.path, [1, 0]);
  assert.equal(src.array, doc.data.items);
  assert.equal(src.preferred, true);
});

test('findTableSource：根数组 / 小数组 / 标量数组 / 无数组', () => {
  // 根数组（例如仅粘贴了数组片段后合并出来的数组）默认用表格
  const rootArr = [makeItem(0), makeItem(1)];
  const s1 = findTableSource(rootArr);
  assert.equal(s1.label, '$');
  assert.equal(s1.preferred, true);

  // 只有一个对象的根数组不自动切表格
  const s2 = findTableSource([makeItem(0)]);
  assert.equal(s2.preferred, false);

  // 对象里的少量对象数组（<5 条）不自动切表格，但表格入口仍可用
  const s3 = findTableSource({ list: [makeItem(0), makeItem(1)] });
  assert.ok(s3);
  assert.equal(s3.label, '$.list');
  assert.equal(s3.preferred, false);

  // 纯标量数组、空数组、没有数组的文档
  assert.equal(findTableSource([1, 2, 3]), null);
  assert.equal(findTableSource({ a: [] }), null);
  assert.equal(findTableSource({ a: 1, b: { c: 'x' } }), null);
});

test('findTableSource：多层里选对象数量最多的数组，支持混合数组', () => {
  const doc = {
    small: [{ a: 1 }],
    data: { list: [1, { a: 1 }, { b: 2 }, null, { c: 3 }] },
    other: { deeper: { hidden: [{ a: 1 }, { b: 2 }] } },
  };
  const src = findTableSource(doc);
  assert.equal(src.label, '$.data.list');
  assert.equal(src.array.length, 5);
  // 间接对象数组在更深层，不在搜索范围
  const deepOnly = { a: { b: { c: [{ x: 1 }, { y: 2 }] } } };
  assert.equal(findTableSource(deepOnly), null);
});

test('buildTableModel：列按识别优先级排序，列宽在合理范围', () => {
  const items = Array.from({ length: 10 }, (_, i) => makeItem(i));
  const model = buildTableModel(findTableSource({ data: { items } }));
  const names = model.columns.map((c) => c.name);
  assert.deepEqual(names, [
    'name', 'id', 'price', 'count', 'cat', 'desc',
    'flag', 'extra', 'image', 'enabled', 'ratio', 'detail', 'tag',
  ]);
  assert.equal(model.rowCount, 10);
  assert.equal(model.totalWidth, 52 + model.columns.reduce((s, c) => s + c.width, 0));
  for (const c of model.columns) {
    assert.ok(c.width >= 64 && c.width <= 320, c.name + ' width=' + c.width);
  }
  assert.equal(model.columns[0].key, 'name');
});

test('buildTableModel：稀疏字段（超过采样数的行里出现新 key）在 5000 行以内仍能补全', () => {
  const rows = Array.from({ length: 310 }, (_, i) => makeItem(i));
  rows[305] = makeItem(305, { late_field: 'hello' });
  const model = buildTableModel(findTableSource({ rows }));
  assert.ok(model.columns.some((c) => c.key === 'late_field'));
});

test('buildTableModel：非对象元素生成「值」列并放在最前', () => {
  const arr = [{ a: 1, b: 2 }, 5, null, 'text', { b: 9, c: 3 }];
  const model = buildTableModel(findTableSource(arr));
  assert.deepEqual(model.columns.map((c) => c.key), [null, 'a', 'b', 'c']);
  const valCol = model.columns[0];
  assert.equal(tableCellValue(arr[1], valCol), 5);
  assert.equal(tableCellValue(arr[0], valCol), undefined);
  assert.equal(tableCellValue(arr[0], model.columns[1]), 1);
  assert.equal(tableCellValue(arr[3], model.columns[1]), undefined);
});

test('tableCell：字符串、数字、布尔、null、缺失、嵌套对象的展示', () => {
  assert.deepEqual(tableCell('a\n b   c'), { text: 'a b c', className: '', title: 'a b c' });
  assert.equal(tableCell(12).text, '12');
  assert.equal(tableCell(12).className, 'val-number');
  assert.equal(tableCell(true).className, 'val-boolean');
  assert.equal(tableCell(null).text, 'null');
  assert.equal(tableCell(null).className, 'val-null');
  assert.equal(tableCell(undefined).text, '');
  assert.equal(tableCell(undefined).className, 'tcell-empty');

  const nested = tableCell({ name: '示例项目A', id: 101, extra: { x: 1 } });
  assert.equal(nested.text, '{name: "示例项目A", id: 101, …}');
  assert.equal(nested.className, 'val-preview');
  assert.ok(nested.title.startsWith('{'));

  const arr = tableCell([1, 2, 3, 4]);
  assert.equal(arr.text, '[1, 2, 3, …]');

  const long = tableCell('x'.repeat(500));
  assert.equal(long.title.length, 401); // 400 + '…'
});
