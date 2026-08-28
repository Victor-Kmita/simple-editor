function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function diffValue(oldValue, newValue, path, ops) {
  if (Array.isArray(newValue)) {
    diffArray(Array.isArray(oldValue) ? oldValue : [], newValue, path, ops);
    return;
  }
  if (isPlainObject(newValue)) {
    const oldObj = isPlainObject(oldValue) ? oldValue : {};
    for (const key of Object.keys(newValue)) {
      diffValue(oldObj[key], newValue[key], [...path, key], ops);
    }
    return;
  }
  if (oldValue !== newValue) {
    ops.push({ type: 'set', path, value: newValue });
  }
}

function diffArray(oldArr, newArr, path, ops) {
  if (newArr.length === oldArr.length) {
    newArr.forEach((item, i) => diffValue(oldArr[i], item, [...path, i], ops));
    return;
  }
  if (newArr.length > oldArr.length) {
    oldArr.forEach((item, i) => diffValue(item, newArr[i], [...path, i], ops));
    for (let i = oldArr.length; i < newArr.length; i++) {
      ops.push({ type: 'insert', path, value: newArr[i] });
    }
    return;
  }
  // newArr is shorter: match remaining new items against old ones in
  // order; unmatched old items are the ones that were removed.
  let ni = 0;
  const removedIndices = [];
  for (let oi = 0; oi < oldArr.length; oi++) {
    if (ni < newArr.length && JSON.stringify(oldArr[oi]) === JSON.stringify(newArr[ni])) {
      ni++;
    } else {
      removedIndices.push(oi);
    }
  }
  // Emit removals highest-index-first so earlier indices in this same
  // batch stay valid as they're applied.
  for (const oi of removedIndices.slice().reverse()) {
    ops.push({ type: 'remove', path, index: oi });
  }
}

export function diffCard(oldValue, newValue) {
  const ops = [];
  diffValue(oldValue, newValue, [], ops);
  return ops;
}
