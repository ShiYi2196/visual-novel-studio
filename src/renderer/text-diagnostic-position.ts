export function textDiagnosticLineAt(offsets: readonly number[], top: number): number | undefined {
  if (!Number.isFinite(top) || top < 0 || offsets.length < 2 || top >= offsets[offsets.length - 1]) return;
  let lower = 0, upper = offsets.length - 1;
  while (lower < upper) {
    const middle = (lower + upper) >>> 1;
    if (offsets[middle] <= top) lower = middle + 1;
    else upper = middle;
  }
  return lower;
}

export function textDiagnosticPosition(point: { x: number; y: number }, box: { width: number; height: number }, viewport: { width: number; height: number }) {
  const left = Math.max(8, Math.min(point.x + 12, viewport.width - box.width - 8));
  const below = point.y + 20;
  const top = below + box.height <= viewport.height - 8 ? below : Math.max(8, point.y - box.height - 12);
  return { left, top };
}
