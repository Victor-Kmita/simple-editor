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
  // order; unmatched old items are the ones that were removed. There is
  // no identity key on array items, so if a surviving item was ALSO
  // edited in the same batch as an unrelated removal, matching can't
  // tell "edited" apart from "removed, and a different item inserted
  // here" — that ambiguous case falls back to remove+insert (loses the
  // edited item's YAML comment, but never loses its data).
  let ni = 0;
  const removedIndices = [];
  for (let oi = 0; oi < oldArr.length; oi++) {
    if (ni < newArr.length && JSON.stringify(oldArr[oi]) === JSON.stringify(newArr[ni])) {
      ni++;
    } else {
      removedIndices.push(oi);
    }
  }
  for (const oi of removedIndices.slice().reverse()) {
    ops.push({ type: 'remove', path, index: oi });
  }
  for (let i = ni; i < newArr.length; i++) {
    ops.push({ type: 'insert', path, value: newArr[i] });
  }
}

export function diffCard(oldValue, newValue) {
  const ops = [];
  diffValue(oldValue, newValue, [], ops);
  return ops;
}
