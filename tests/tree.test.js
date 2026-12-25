import test from 'node:test';
import assert from 'node:assert/strict';

import { createTree, previewValue } from '../web/core/tree.js';
import { searchValue } from '../web/core/search.js';

function makeDoc() {
  const props = [];
  for (let i = 0; i < 50; i++) {
    props.push({ id: i, name: i === 3 ? 'needle-gift' : 'gift-' + i, price: 100 + i, meta: { tag: i % 2 ? 'odd' : 'even' } });
  }
  return { code: 12000, data: { props }, message: '' };
}

function collectValues(tree) {
  return tree.rows.map((n) => n.value);
}

test('默认展开：根展开、深度<=2 的容器在行数预算内展开，数组项保持折叠', () => {
  const doc = makeDoc();
  const tree = createTree(doc);
  tree.autoExpand({ maxRows: 1000, maxDepth: 2 });
  const keys = tree.rows.map((n) => (n.parent === tree.root ? n.key : null)).filter((k) => k !== null);
  assert.deepEqual(keys, ['code', 'data', 'message']);
  const propsRowIndex = tree.rows.findIndex((n) => n.key === 'props');
  assert.ok(propsRowIndex >= 0);
  assert.equal(tree.rows[propsRowIndex].expanded, true);
  // props 的 50 个对象项都处于可见状态且未展开
  const items = tree.rows.filter((n) => n.parent === tree.rows[propsRowIndex]);
  assert.equal(items.length, 50);
  assert.ok(items.every((n) => n.expanded === false));
  // 50 个数据行 + 3 个展开容器（root / data / props）各补一行收尾括号
  assert.equal(tree.rows.length, 1 + 3 + 1 + 50 + 3);
  const closing = tree.rows.filter((n) => n.closing);
  assert.deepEqual(
    closing.map((n) => ({ type: n.type, depth: n.depth })),
    [
      { type: 'array', depth: 2 },
      { type: 'object', depth: 1 },
      { type: 'object', depth: 0 },
    ],
  );
});

test('展开的容器在子节点之后显示收尾括号行；折叠后收尾行消失', () => {
  const tree = createTree({ a: { x: 1 }, b: [1, 2] });
  tree.autoExpand();
  const shape = tree.rows.map((n) => {
    if (n.closing) return n.type === 'object' ? '}' : ']';
    if (n.key === null) return 'root';
    return n.key;
  });
  assert.deepEqual(shape, ['root', 'a', 'x', '}', 'b', 0, 1, ']', '}']);
  // 收尾行不进入 rowIndexById，避免影响搜索定位（root、a、x、b、数组两个元素，共 6 个节点）
  assert.equal(tree.rowIndexById.has(0), false);
  assert.equal(tree.rowIndexById.size, 6);

  const a = tree.rows.find((n) => n.key === 'a');
  tree.toggle(a);
  const shape2 = tree.rows.map((n) => {
    if (n.closing) return n.type === 'object' ? '}' : ']';
    if (n.key === null) return 'root';
    return n.key;
  });
  assert.deepEqual(shape2, ['root', 'a', 'b', 0, 1, ']', '}']);
});

test('大数组不会把整个树撑开', () => {
  const big = Array.from({ length: 5000 }, (_, i) => ({ id: i, v: 'x'.repeat(10) }));
  const tree = createTree(big);
  tree.autoExpand({ maxRows: 1000, maxDepth: 2 });
  assert.equal(tree.root.expanded, true);
  // root + 5000 items + root 的收尾 }
  assert.equal(tree.rows.length, 1 + 5000 + 1);
  assert.ok(tree.rows.every((n, i) => i === 0 || n.expanded === false));
  assert.equal(tree.rows[tree.rows.length - 1].closing, true);
});

test('autoExpand：根数组里的对象项默认保持折叠（直接展示识别预览），不逐个展开', () => {
  const arr = [
    { id: 3321, name: '示例项目A', price: 28 },
    { id: 155, name: '示例项目B', price: 28 },
  ];
  const tree = createTree(arr);
  tree.autoExpand();
  assert.deepEqual(tree.rows.filter((n) => !n.closing).map((n) => n.key), [null, 0, 1]);
  const items = tree.rows.filter((n) => n.parent === tree.root);
  assert.equal(items.length, 2);
  assert.ok(items.every((n) => n.expanded === false && n.children === null));
  // 根数组展开，最后一行是收尾的 ]
  assert.equal(tree.rows[tree.rows.length - 1].closing, true);
  assert.equal(tree.rows[tree.rows.length - 1].type, 'array');

  // 对象里的唯一数组（props）仍然默认展开，数组项保持折叠
  const nested = createTree({ code: 0, data: { props: arr }, message: '' });
  nested.autoExpand();
  const props = nested.rows.find((n) => n.key === 'props');
  assert.equal(props.expanded, true);
  assert.ok(nested.rows.filter((n) => n.parent === props).every((n) => !n.expanded));
});

test('autoExpand 整层展开，不会只展开数组前几项', () => {
  // 300 个对象：全部展开项的话行数太多，所以所有项都保持折叠
  const arr = Array.from({ length: 300 }, (_, i) => ({ id: i, name: 'n' + i, extra: { x: i } }));
  const t1 = createTree(arr);
  t1.autoExpand({ maxRows: 1000, maxDepth: 2 });
  // root + 300 items + 收尾 ]
  assert.equal(t1.rows.length, 301 + 1);
  assert.ok(t1.rows.every((n, i) => i === 0 || n.expanded === false));

  // 唯一的超大数组（嵌套在对象里）应展开，方便直接浏览
  const t2 = createTree({ code: 0, data: { props: arr }, message: '' });
  t2.autoExpand({ maxRows: 1000, maxDepth: 2 });
  const props = t2.rows.find((n) => n.key === 'props');
  assert.equal(props.expanded, true);
  // root / data / props 三个展开容器各有一行收尾括号
  assert.equal(t2.rows.length, 1 + 3 + 1 + 300 + 3);
  assert.ok(t2.rows.filter((n) => n.parent === props).every((n) => !n.expanded));
});

test('toggle 懒加载子节点并正确维护行', () => {
  const doc = { a: { b: [1, 2, 3] }, c: 'x' };
  const tree = createTree(doc);
  tree.autoExpand();
  // root {a, c}; a expanded? depth 1 <=2 且行数预算内 → expanded; b depth 2 expanded
  const a = tree.rows.find((n) => n.key === 'a');
  assert.equal(a.expanded, true);
  assert.ok(a.children);
  assert.equal(tree.toggle(a), true);
  assert.equal(a.expanded, false);
  assert.deepEqual(tree.rows.map((n) => n.key), [null, 'a', 'c', null]);
  assert.equal(tree.rows[3].closing, true);
  tree.toggle(a);
  assert.deepEqual(tree.rows.map((n) => n.key), [null, 'a', 'b', 0, 1, 2, null, null, 'c', null]);
  assert.deepEqual(
    tree.rows.filter((n) => n.closing).map((n) => n.type),
    ['array', 'object', 'object'],
  );
});

test('展开到路径 & 复制路径', () => {
  const doc = makeDoc();
  const tree = createTree(doc);
  tree.autoExpand();
  const search = searchValue(doc, 'needle');
  assert.equal(search.matches.length, 1);
  const node = tree.expandPath(search.matches[0]);
  assert.equal(node.value, 'needle-gift');
  assert.equal(tree.nodePath(node), '$.data.props[3].name');
  const idx = tree.rowIndexById.get(node.id);
  assert.ok(idx >= 0);
  assert.equal(tree.rows[idx], node);

  const p = tree.expandPath([1, 0, 4, 3]);
  assert.equal(p.type, 'object');
  assert.equal(tree.nodePath(p), '$.data.props[4].meta');
  assert.equal(tree.nodePath(tree.expandPath([1, 0, 4, 2])), '$.data.props[4].price');
});

test('collapseAll 保留根展开，仅显示顶层字段', () => {
  const tree = createTree(makeDoc());
  tree.autoExpand();
  assert.ok(tree.rows.length > 10);
  tree.collapseAll();
  // 根保持展开，所以末尾还有一行收尾的 }
  assert.deepEqual(tree.rows.map((n) => n.key), [null, 'code', 'data', 'message', null]);
  assert.equal(tree.rows[4].closing, true);
  assert.equal(tree.rows[4].type, 'object');
});

test('searchValue：key、字符串、数字、中文、大小写不敏感', () => {
  const doc = { Code: 12000, data: { list: [{ name: '月仙寄思*1天', id: 639 }, { name: 'PK赢礼', id: 1040 }] }, '中文键': true, empty: null };
  assert.deepEqual(searchValue(doc, 'code').matches, [[0]]);
  assert.deepEqual(searchValue(doc, '12000').matches, [[0]]);
  assert.deepEqual(searchValue(doc, '月仙').matches, [[1, 0, 0, 0]]);
  assert.deepEqual(searchValue(doc, 'pk').matches, [[1, 0, 1, 0]]);
  assert.deepEqual(searchValue(doc, '中文键').matches, [[2]]);
  assert.deepEqual(searchValue(doc, 'null').matches, [[3]]);
  assert.deepEqual(searchValue(doc, '不存在的').matches, []);
  assert.deepEqual(searchValue(doc, '').matches, []);
  // 数组下标本身不作为 key 匹配
  const arrDoc = { list: ['a', 'b', 'c'] };
  assert.deepEqual(searchValue(arrDoc, '0').matches, []);
  assert.deepEqual(searchValue(arrDoc, '1').matches, []);
  assert.deepEqual(searchValue(arrDoc, 'b').matches, [[0, 1]]);
});

test('searchValue 命中容器 key 时返回容器路径，命中其子项时返回子项路径', () => {
  const doc = { gift: { name: 'gift card' } };
  const { matches } = searchValue(doc, 'gift');
  assert.deepEqual(matches, [[0], [0, 0]]);
});

test('searchValue limit / truncated', () => {
  const doc = Array.from({ length: 20 }, (_, i) => 'hit' + i);
  const res = searchValue(doc, 'hit', { limit: 5 });
  assert.equal(res.matches.length, 5);
  assert.equal(res.truncated, true);
});

test('previewValue：折叠对象优先展示 name / id / price 等识别字段', () => {
  const item = {
    flag: false,
    category: 'demo',
    count: 244,
    desc: '',
    extra: { image: '', source: { zh: '示例来源' } },
    image: 'https://cdn.example.com/images/a.png',
    id: 101,
    enabled: true,
    ratio: 0,
    name: '示例项目A',
    price: 28,
    tag: '',
  };
  assert.equal(previewValue(item), '{name: "示例项目A", id: 101, price: 28, …}');

  // 没有优先字段时，按原始顺序取前几个标量
  assert.equal(previewValue({ a: 1, b: 'x', c: true, d: null }), '{a: 1, b: "x", c: true, …}');
  // 字段很少时完整展示，不加省略号
  assert.equal(previewValue({ id: 1, name: 'x' }), '{name: "x", id: 1}');
  assert.equal(previewValue({}), '{}');
  // 超长字符串截断
  assert.equal(previewValue({ name: 'a'.repeat(30) }, { maxString: 10 }), '{name: "aaaaaaaaaa…"}');
  // 标量
  assert.equal(previewValue(null), 'null');
  assert.equal(previewValue('hi'), '"hi"');
  assert.equal(previewValue(12), '12');
  // 数组
  assert.equal(previewValue([1, 2, 3, 4]), '[1, 2, 3, …]');
  assert.equal(previewValue([{ a: 1 }, [1]]), '[{…}, […]]');
  assert.equal(previewValue([]), '[]');
  // 全是容器字段的对象
  assert.equal(previewValue({ nested: { x: 1 } }), '{…}');
});

test('cloneWithLimit 保留结构并对超限节点截断', () => {
  const tree = createTree({ a: [1, 2, 3] });
  const cloned = tree.cloneWithLimit({ a: [1, 2, 3] }, 100);
  assert.deepEqual(cloned.value, { a: [1, 2, 3] });
  assert.equal(cloned.truncated, false);
  const limited = tree.cloneWithLimit({ a: [1, 2, 3] }, 3);
  assert.equal(limited.truncated, true);
});
