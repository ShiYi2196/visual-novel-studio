export function formatScrubTime(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.round(Math.max(0, seconds) * 100) : 0;
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(total / 360000);
  return (hours ? pad(hours) + ':' : '') + pad(Math.floor(total / 6000) % 60) + ':' + pad(Math.floor(total / 100) % 60) + '.' + pad(total % 100);
}

export function scrubTimeAtPixel(pixel: number, zoom: number, limit: number, sortedPoints: readonly number[]): number {
  if (!Number.isFinite(pixel) || !Number.isFinite(zoom) || zoom <= 0 || !Number.isFinite(limit) || limit <= 0) return 0;
  const time = Math.max(0, Math.min(limit, pixel / zoom));
  if (time === 0 || time === limit) return time;
  let low = 0, high = sortedPoints.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sortedPoints[middle] < time) low = middle + 1;
    else high = middle;
  }
  const before = sortedPoints[low - 1] ?? -Infinity, after = sortedPoints[low] ?? Infinity;
  const nearest = time - before <= after - time ? before : after;
  if (nearest >= 0 && nearest <= limit && Math.abs(nearest * zoom - time * zoom) <= 8) return nearest;
  return Math.min(limit, Math.round(time * 100) / 100);
}
