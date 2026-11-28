type Size = { width: number; height: number };
export interface RippleDisplaySize extends Size { rotated: boolean }

export function rippleNeedsConservativeSize(matrix: { b: number; c: number; is2D?: boolean } | null) {
  return !matrix || matrix.is2D === false || matrix.b !== 0 || matrix.c !== 0;
}

export function rippleOutputSize(logical: Size, display: RippleDisplaySize | undefined, dpr: number, limit: Size, moving = false): Size {
  if (!display || !(display.width > 0 && display.height > 0 && dpr > 0)) return logical;
  const diagonal = Math.hypot(display.width, display.height) * dpr;
  const step = moving ? 64 : 1;
  const width = Math.ceil((display.rotated ? Math.max(logical.width, diagonal) : display.width * dpr) / step) * step;
  const height = Math.ceil((display.rotated ? Math.max(logical.height, diagonal) : display.height * dpr) / step) * step;
  return width <= limit.width && height <= limit.height ? { width, height } : logical;
}
