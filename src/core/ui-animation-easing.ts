export const uiAnimationEasings = { linear: '匀速', ease: '缓入缓出', easein: '缓入', easeout: '缓出' } as const;
export type UiAnimationEasing = keyof typeof uiAnimationEasings;

export function uiAnimationValue(from: number, to: number, progress: number, easing: UiAnimationEasing): number {
  const position = Math.max(0, Math.min(1, progress));
  const eased = easing === 'linear' ? position : easing === 'easein' ? 1 - Math.cos(position * Math.PI / 2) : easing === 'easeout' ? Math.sin(position * Math.PI / 2) : .5 - Math.cos(position * Math.PI) / 2;
  return from + (to - from) * eased;
}
