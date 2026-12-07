export const animationEasingIds = ['linear', 'ease', 'easein', 'easeout', 'step'] as const;
export const visualEasingIds = [...animationEasingIds, 'outquad'] as const;
export type AnimationEasing = typeof animationEasingIds[number];
export const animationEasingLabels = { linear: '匀速', ease: '缓入缓出', easein: '缓入', easeout: '缓出', step: '瞬切' } as const satisfies Record<AnimationEasing, string>;
export const visualEasingLabels = { ...animationEasingLabels, linear: '线性', outquad: '二次缓出' } as const;

export const stepProgress = (progress: number): 0 | 1 => progress >= 1 ? 1 : 0;

export function animationProgress(easing: typeof visualEasingIds[number], progress: number): number {
  const position = Math.min(1, Math.max(0, progress));
  switch (easing) {
    case 'step': return stepProgress(position);
    case 'linear': return position;
    case 'easein': return 1 - Math.cos(position * Math.PI / 2);
    case 'easeout': return Math.sin(position * Math.PI / 2);
    case 'outquad': return 1 - (1 - position) ** 2;
    case 'ease': return .5 - Math.cos(position * Math.PI) / 2;
  }
}

export const interpolateAnimationValue = (from: number, to: number, amount: number) => amount === 0 ? from : amount === 1 ? to : from + (to - from) * amount;
