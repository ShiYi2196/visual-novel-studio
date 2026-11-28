export interface StoryPassageCardSize { width: number; height: number }

export const defaultStoryPassageCardSize: Readonly<StoryPassageCardSize> = { width: 340, height: 252 };
export const minStoryPassageCardSize: Readonly<StoryPassageCardSize> = { width: 260, height: 176 };
export const maxStoryPassageCardSize: Readonly<StoryPassageCardSize> = { width: 1200, height: 1000 };

export function readStoryPassageCardSizes(value: unknown): Map<string, StoryPassageCardSize> {
  const sizes = new Map<string, StoryPassageCardSize>();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return sizes;
  for (const [id, size] of Object.entries(value)) {
    if (!size || typeof size !== 'object' || !Number.isInteger(size.width) || !Number.isInteger(size.height)) continue;
    if (size.width < minStoryPassageCardSize.width || size.width > maxStoryPassageCardSize.width
      || size.height < minStoryPassageCardSize.height || size.height > maxStoryPassageCardSize.height) continue;
    sizes.set(id, { width: size.width, height: size.height });
  }
  return sizes;
}

export function resizeStoryPassageCard(origin: StoryPassageCardSize, deltaX: number, deltaY: number, zoom = 1): StoryPassageCardSize {
  const width = origin.width + deltaX / zoom, height = origin.height + deltaY / zoom;
  return {
    width: Math.round(Math.min(maxStoryPassageCardSize.width, Math.max(minStoryPassageCardSize.width, width))),
    height: Math.round(Math.min(maxStoryPassageCardSize.height, Math.max(minStoryPassageCardSize.height, height))),
  };
}
