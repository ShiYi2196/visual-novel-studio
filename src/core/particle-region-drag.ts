import type { ParticleEmissionRect, ParticleRegionAxis } from './particle-authoring';

export type ParticleRegionCorner = 'nw' | 'ne' | 'sw' | 'se';
export type ParticleRegionHandle = 'move' | ParticleRegionCorner;

export function particleRegionEditableAxes(handle: ParticleRegionHandle, locked: ReadonlySet<ParticleRegionAxis>) {
  if (handle === 'move') return { horizontal: !locked.has('x'), vertical: !locked.has('y') };
  return {
    horizontal: !locked.has('width') && (!handle.endsWith('w') || !locked.has('x')),
    vertical: !locked.has('height') && (!handle.startsWith('n') || !locked.has('y')),
  };
}

function validInterval(position: number, size: number) {
  return Number.isFinite(position) && size > 0 && Number.isFinite(position + size) && position + size > position;
}

export function particleRegionBounds(region: ParticleEmissionRect, width: number, height: number): ParticleEmissionRect | undefined {
  if (!(width > 0) || !(height > 0)) return;
  const bounds = { x: (region.x - .5) * width, y: (region.y - .5) * height, width: region.width * width, height: region.height * height };
  if (validInterval(bounds.x, bounds.width) && validInterval(bounds.y, bounds.height)) return bounds;
}

export function particleRegionDragPatch(
  region: ParticleEmissionRect, handle: ParticleRegionHandle, delta: Pick<ParticleEmissionRect, 'x' | 'y'>,
  locked: ReadonlySet<ParticleRegionAxis>, minimum: Pick<ParticleEmissionRect, 'width' | 'height'>,
): Partial<ParticleEmissionRect> {
  const axes = particleRegionEditableAxes(handle, locked), patch: Partial<ParticleEmissionRect> = {};
  const adjust = (position: 'x' | 'y', size: 'width' | 'height', leading: boolean) => {
    const offset = delta[position], length = region[size], start = region[position];
    if (!Number.isFinite(offset) || Math.abs(offset) < 1e-10 || !validInterval(start, length)) return;
    if (handle === 'move') {
      const next = start + offset;
      if (next !== start && validInterval(next, length)) patch[position] = next;
      return;
    }
    const floor = Math.min(length, minimum[size]);
    if (!(floor > 0)) return;
    const next = Math.max(floor, length + (leading ? -offset : offset));
    if (next === length) return;
    const origin = leading ? start + (length - next) : start;
    if ((leading && origin === start) || !validInterval(origin, next)) return;
    if (leading) patch[position] = origin;
    patch[size] = next;
  };
  if (axes.horizontal) adjust('x', 'width', handle.endsWith('w'));
  if (axes.vertical) adjust('y', 'height', handle.startsWith('n'));
  return patch;
}
