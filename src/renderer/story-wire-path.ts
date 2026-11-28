import { parseBezierSegments } from './blueprint-selection';

export interface StoryWireBounds { x: number; y: number; width: number; height: number }
export function storyWireBounds(path: string): StoryWireBounds | undefined {
  const segments = parseBezierSegments(path);
  if (!segments.length) return;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const extrema = (start: number, first: number, second: number, end: number) => {
    const quadratic = -start + 3 * first - 3 * second + end;
    const linear = 2 * (start - 2 * first + second);
    const constant = first - start;
    const discriminant = linear * linear - 4 * quadratic * constant;
    const roots = Math.abs(quadratic) < 1e-12 ? Math.abs(linear) < 1e-12 ? [] : [-constant / linear]
      : discriminant < 0 ? [] : [(-linear + Math.sqrt(discriminant)) / (2 * quadratic), (-linear - Math.sqrt(discriminant)) / (2 * quadratic)];
    return [start, end, ...roots.filter(time => time > 0 && time < 1).map(time => {
      const remaining = 1 - time;
      return remaining ** 3 * start + 3 * remaining ** 2 * time * first + 3 * remaining * time ** 2 * second + time ** 3 * end;
    })];
  };
  for (const [start, first, second, end] of segments) {
    const horizontal = extrema(start.x, first.x, second.x, end.x), vertical = extrema(start.y, first.y, second.y, end.y);
    left = Math.min(left, ...horizontal); right = Math.max(right, ...horizontal);
    top = Math.min(top, ...vertical); bottom = Math.max(bottom, ...vertical);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Route backwards and self links above their endpoint cards using smooth cubic segments. */
export function storyReturnWirePath(sx: number, sy: number, tx: number, ty: number, source: StoryWireBounds, target: StoryWireBounds, lane = 0): [string, number, number] {
  const top = Math.min(source.y, target.y) - 42 - lane * 20;
  const right = Math.max(sx, source.x + source.width) + 36 + lane * 8;
  const left = Math.min(tx, target.x) - 36 - lane * 8;
  const radius = 16;
  const parts = [
    `M${sx},${sy}`,
    `C${sx + 18},${sy} ${right},${sy} ${right},${sy - radius}`,
    `C${right},${sy - radius} ${right},${top + radius} ${right},${top + radius}`,
    `C${right},${top + 5} ${right - 5},${top} ${right - radius},${top}`,
    `C${right - radius},${top} ${left + radius},${top} ${left + radius},${top}`,
    `C${left + 5},${top} ${left},${top + 5} ${left},${top + radius}`,
    `C${left},${top + radius} ${left},${ty - radius} ${left},${ty - radius}`,
    `C${left},${ty} ${tx - 18},${ty} ${tx},${ty}`,
  ];
  return [parts.join(' '), (left + right) / 2, top];
}
