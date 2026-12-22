// Detect an entirely empty bordered row in a rendered activity table.
// Text, photos, handwriting and drawn objects all leave pixels and prevent a match.
export function emptyPdfTableRows({ data, width, height }, anchors = []) {
  const dark = (x, y, limit = 175) => {
    const i = (y * width + x) * 4;
    return data[i + 3] > 120 && Math.min(data[i], data[i + 1], data[i + 2]) < limit;
  };
  const lines = [],
    minWidth = Math.max(160, width * 0.48);
  for (let y = 0; y < height; y++) {
    let start = -1,
      last = -1,
      best = null;
    for (let x = 0; x < width; x++) {
      if (dark(x, y)) {
        if (start < 0) start = x;
        last = x;
      } else if (start >= 0 && x - last > 2) {
        if (last - start >= minWidth && (!best || last - start > best.right - best.left))
          best = { left: start, right: last };
        start = -1;
      }
    }
    if (start >= 0 && last - start >= minWidth && (!best || last - start > best.right - best.left))
      best = { left: start, right: last };
    if (best) {
      const prev = lines.at(-1);
      if (
        prev &&
        y - prev.bottom <= 3 &&
        Math.abs(prev.left - best.left) < 5 &&
        Math.abs(prev.right - best.right) < 5
      )
        prev.bottom = y;
      else lines.push({ ...best, top: y, bottom: y });
    }
  }
  const found = [];
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1],
      b = lines[i],
      top = a.bottom + 4,
      bottom = b.top - 4;
    if (bottom - top < 22 || Math.abs(a.left - b.left) > 6 || Math.abs(a.right - b.right) > 6)
      continue;
    if (
      !anchors.some(
        (p) =>
          p.y < a.top && p.y > a.top - height * 0.65 && p.x >= a.left - 5 && p.x <= a.right + 5,
      )
    )
      continue;
    const columns = [];
    for (let x = a.left; x <= a.right; x++) {
      let count = 0;
      for (let y = top; y <= bottom; y++) if (dark(x, y)) count++;
      if (count / (bottom - top + 1) > 0.88) {
        if (!columns.length || x - columns.at(-1).end > 3) columns.push({ start: x, end: x });
        else columns.at(-1).end = x;
      }
    }
    if (columns.length < 3 || columns[0].start > a.left + 6 || columns.at(-1).end < a.right - 6)
      continue;
    let occupied = false;
    for (let col = 1; col < columns.length && !occupied; col++) {
      const left = columns[col - 1].end + 4,
        right = columns[col].start - 4;
      if (right <= left) {
        occupied = true;
        break;
      }
      for (let y = top; y <= bottom && !occupied; y++)
        for (let x = left; x <= right; x++)
          if (dark(x, y, 235)) {
            occupied = true;
            break;
          }
    }
    if (!occupied) found.push({ top: a.top, bottom: b.bottom, left: a.left, right: a.right });
  }
  return found;
}
