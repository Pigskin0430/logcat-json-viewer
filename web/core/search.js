import { valueType } from './tree.js';

function contains(hay, lowerQuery) {
  if (hay == null) return false;
  return String(hay).toLowerCase().indexOf(lowerQuery) !== -1;
}

/**
 * 在整棵 JSON（包括未展开部分）里搜索 key / 标量值，返回匹配节点的路径（子节点序号数组）。
 * 路径与 createTree 里的子节点序号一致，可直接交给 tree.expandPath(path)。
 *
 * @returns {{matches: number[][], truncated: boolean}}
 */
export function searchValue(rootValue, query, { limit = 3000, maxVisit = 2_000_000 } = {}) {
  const q = String(query == null ? '' : query).toLowerCase();
  const matches = [];
  let truncated = false;
  if (!q) return { matches, truncated };

  const rootEntry = { value: rootValue, parent: null, ordinal: -1, keyName: null };
  const stack = [rootEntry];
  let visited = 0;

  function materializePath(entry) {
    const path = [];
    let e = entry;
    while (e.parent) {
      path.push(e.ordinal);
      e = e.parent;
    }
    path.reverse();
    return path;
  }

  while (stack.length) {
    if (matches.length >= limit || ++visited > maxVisit) {
      truncated = true;
      break;
    }
    const entry = stack.pop();
    const type = valueType(entry.value);

    if (type === 'object') {
      if (entry.keyName !== null && contains(entry.keyName, q)) matches.push(materializePath(entry));
      const obj = entry.value;
      const keys = Object.keys(obj);
      for (let i = keys.length - 1; i >= 0; i--) {
        stack.push({ value: obj[keys[i]], parent: entry, ordinal: i, keyName: keys[i] });
      }
    } else if (type === 'array') {
      if (entry.keyName !== null && contains(entry.keyName, q)) matches.push(materializePath(entry));
      const arr = entry.value;
      for (let i = arr.length - 1; i >= 0; i--) {
        stack.push({ value: arr[i], parent: entry, ordinal: i, keyName: null });
      }
    } else {
      const keyHit = entry.keyName !== null && contains(entry.keyName, q);
      const valText = type === 'string' ? entry.value : String(entry.value);
      const valHit = contains(valText, q);
      if (keyHit || valHit) matches.push(materializePath(entry));
    }
  }

  return { matches, truncated };
}
