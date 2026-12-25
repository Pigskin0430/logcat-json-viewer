export function valueType(v) {
  if (v === null) return 'null';
  const t = typeof v;
  if (t === 'object') return Array.isArray(v) ? 'array' : 'object';
  return t; // string | number | boolean
}

export function isContainerType(t) {
  return t === 'object' || t === 'array';
}

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// 折叠对象时优先展示这些能快速识别内容的字段
const PREVIEW_KEY_PRIORITY = ['name', 'title', 'id', 'price', 'count', 'cat', 'type', 'code', 'desc', 'status', 'label', 'key'];

function previewScalar(v, maxString) {
  if (v === null) return 'null';
  if (typeof v === 'string') {
    if (v.length > maxString) {
      const head = JSON.stringify(v.slice(0, maxString));
      return head.slice(0, -1) + '…"';
    }
    return JSON.stringify(v);
  }
  return String(v);
}

/**
 * 单行紧凑预览：
 * - 对象：优先挑 name / id / price 等识别字段（最多 maxFields 个标量字段），如
 *   `{name: "示例项目A", id: 101, price: 28, …}`；
 * - 数组：前 maxItems 个元素，如 `[1, 2, 3, …]`。
 * 用于树上折叠节点和表格里的嵌套单元格，让人不用展开就能认出是哪个对象。
 */
export function previewValue(value, opts = {}) {
  const maxFields = opts.maxFields ?? 3;
  const maxItems = opts.maxItems ?? 3;
  const maxString = opts.maxString ?? 24;

  if (value === null || typeof value !== 'object') return previewScalar(value, maxString);

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const parts = [];
    const n = Math.min(value.length, maxItems);
    for (let i = 0; i < n; i++) {
      const v = value[i];
      if (v === null || typeof v !== 'object') parts.push(previewScalar(v, maxString));
      else parts.push(Array.isArray(v) ? '[…]' : '{…}');
    }
    let inner = parts.join(', ');
    if (value.length > n) inner += ', …';
    return '[' + inner + ']';
  }

  const keys = Object.keys(value);
  if (keys.length === 0) return '{}';
  const scalarKeys = keys.filter((k) => {
    const v = value[k];
    return v === null || typeof v !== 'object';
  });
  if (scalarKeys.length === 0) return '{…}';

  const byLower = new Map();
  for (const k of scalarKeys) {
    const lower = k.toLowerCase();
    if (!byLower.has(lower)) byLower.set(lower, k);
  }
  const picked = [];
  const used = new Set();
  for (const p of PREVIEW_KEY_PRIORITY) {
    const k = byLower.get(p);
    if (k && !used.has(k)) {
      picked.push(k);
      used.add(k);
      if (picked.length >= maxFields) break;
    }
  }
  if (picked.length < maxFields) {
    for (const k of scalarKeys) {
      if (used.has(k)) continue;
      picked.push(k);
      used.add(k);
      if (picked.length >= maxFields) break;
    }
  }

  const parts = picked.map((k) => k + ': ' + previewScalar(value[k], maxString));
  let inner = parts.join(', ');
  if (keys.length > picked.length) inner += ', …';
  return '{' + inner + '}';
}

export function previewNode(node, opts = {}) {
  return previewValue(node.value, opts);
}

/**
 * 懒加载的 JSON 树模型：子节点只在展开/展开到指定路径时才创建，
 * rows 是当前展开状态下的可见行（先序）。
 */
export function createTree(rootValue) {
  let nextId = 1;
  let rows = [];
  let rowById = new Map();

  function makeNode(value, key, parent, depth) {
    return {
      id: nextId++,
      key,
      value,
      type: valueType(value),
      parent,
      depth,
      children: null,
      keys: null,
      expanded: false,
    };
  }

  const root = makeNode(rootValue, null, null, 0);

  function childCount(node) {
    if (node.type === 'array') return node.value.length;
    if (node.type === 'object') {
      if (!node.keys) node.keys = Object.keys(node.value);
      return node.keys.length;
    }
    return 0;
  }

  function ensureChildren(node) {
    if (node.children) return node.children;
    if (!isContainerType(node.type)) return null;
    const kids = [];
    if (node.type === 'array') {
      const arr = node.value;
      for (let i = 0; i < arr.length; i++) kids.push(makeNode(arr[i], i, node, node.depth + 1));
    } else {
      if (!node.keys) node.keys = Object.keys(node.value);
      const keys = node.keys;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        kids.push(makeNode(node.value[k], k, node, node.depth + 1));
      }
    }
    node.children = kids;
    return kids;
  }

  /** 展开的容器在子节点之后补一行收尾括号（} 或 ]），伪节点复用缓存对象 */
  function closingRow(node) {
    if (!node._closing) {
      node._closing = {
        id: 0,
        closing: true,
        target: node,
        type: node.type,
        depth: node.depth,
        key: null,
        value: undefined,
        parent: null,
        children: null,
        expanded: false,
      };
    }
    return node._closing;
  }

  function rebuildRows() {
    rows = [];
    rowById = new Map();
    const stack = [root];
    while (stack.length) {
      const item = stack.pop();
      if (item && item.closing) {
        rows.push(item);
        continue;
      }
      const n = item;
      rowById.set(n.id, rows.length);
      rows.push(n);
      if (n.expanded && n.children) {
        stack.push(closingRow(n));
        for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
      }
    }
  }

  function setExpanded(node, expanded) {
    if (!isContainerType(node.type)) return false;
    if (expanded) {
      ensureChildren(node);
      node.expanded = true;
    } else {
      node.expanded = false;
    }
    rebuildRows();
    return true;
  }

  function toggle(node) {
    return setExpanded(node, !node.expanded);
  }

  /**
   * 默认展开策略：
   * - 根节点一定展开；
   * - 按层级整层决定是否展开（同一层要么全展开，要么全不展开，不会只展开数组前几项）；
   * - 深度 <= maxDepth 的容器层，若这一层全部展开后总行数不超过 maxRows 就展开；
   *   或者这一层只有一个容器且它的子节点数不超过 singleLimit（例如唯一的超大数组）也展开；
   * - 只构建/遍历容器节点。
   */
  function autoExpand({ maxRows = 1000, maxDepth = 2, singleLimit = 100000 } = {}) {
    if (!isContainerType(root.type)) {
      rebuildRows();
      return;
    }
    root.expanded = true;
    ensureChildren(root);
    let rowsCount = 1 + root.children.length;
    // 数组元素对象默认保持折叠：树里直接显示一行识别预览（name / id / price…），不用逐个点开
    const expandable = (n) => isContainerType(n.type) && childCount(n) > 0 && !(n.parent && n.parent.type === 'array');
    let level = root.children.filter(expandable);
    let depth = 1;

    while (level.length > 0 && depth <= maxDepth) {
      let added = 0;
      for (const n of level) added += childCount(n);
      const canExpand = rowsCount + added <= maxRows || (level.length === 1 && added <= singleLimit);
      if (!canExpand) break;

      const next = [];
      for (const n of level) {
        n.expanded = true;
        ensureChildren(n);
        for (const ch of n.children) {
          if (expandable(ch)) next.push(ch);
        }
      }
      rowsCount += added;
      level = next;
      depth++;
    }
    rebuildRows();
  }

  /** 全部折叠（根节点保持展开，便于看到顶层字段） */
  function collapseAll() {
    if (!isContainerType(root.type)) {
      rebuildRows();
      return;
    }
    const stack = root.children ? root.children.slice() : [];
    while (stack.length) {
      const n = stack.pop();
      n.expanded = false;
      if (n.children) for (const ch of n.children) stack.push(ch);
    }
    root.expanded = true;
    ensureChildren(root);
    rebuildRows();
  }

  /** 展开 path（子节点序号数组）上的所有祖先，返回目标节点 */
  function expandPath(path) {
    if (!Array.isArray(path)) return null;
    if (path.length === 0) return root;
    if (!isContainerType(root.type)) return null;
    root.expanded = true;
    ensureChildren(root);
    let node = root;
    for (let i = 0; i < path.length; i++) {
      const idx = path[i];
      if (!node.children || idx < 0 || idx >= node.children.length) return null;
      node = node.children[idx];
      if (i < path.length - 1) {
        if (!isContainerType(node.type)) return null;
        node.expanded = true;
        ensureChildren(node);
      }
    }
    rebuildRows();
    return node;
  }

  /** 复制路径，例如 $.data.props[12].name */
  function nodePath(node) {
    if (!node || node === root) return '$';
    const parts = [];
    let cur = node;
    while (cur && cur !== root) {
      const p = cur.parent;
      if (p && p.type === 'array') parts.push('[' + cur.key + ']');
      else if (typeof cur.key === 'string' && IDENT_RE.test(cur.key)) parts.push('.' + cur.key);
      else parts.push('[' + JSON.stringify(cur.key) + ']');
      cur = p;
    }
    parts.reverse();
    return '$' + parts.join('');
  }

  /**
   * 序列化节点值：最多 maxNodes 个节点，超出部分用占位字符串表示（仅用于复制预览，不做循环检测）。
   */
  function cloneWithLimit(value, maxNodes = 200000) {
    let count = 0;
    let truncated = false;
    function walk(v) {
      if (++count > maxNodes) {
        truncated = true;
        return '…';
      }
      if (v === null || typeof v !== 'object') return v;
      if (Array.isArray(v)) {
        const out = new Array(v.length);
        for (let i = 0; i < v.length; i++) out[i] = walk(v[i]);
        return out;
      }
      const out = {};
      for (const k of Object.keys(v)) out[k] = walk(v[k]);
      return out;
    }
    const cloned = walk(value);
    return { value: cloned, truncated };
  }

  rebuildRows();

  return {
    get root() {
      return root;
    },
    get rows() {
      return rows;
    },
    get rowIndexById() {
      return rowById;
    },
    childCount,
    ensureChildren,
    setExpanded,
    toggle,
    autoExpand,
    collapseAll,
    expandPath,
    nodePath,
    cloneWithLimit,
  };
}
