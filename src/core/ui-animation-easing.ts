import { animationEasingLabels, animationProgress, interpolateAnimationValue } from './animation-easing';

export const uiAnimationEasings = animationEasingLabels;
export type UiAnimationEasing = keyof typeof uiAnimationEasings;

export function uiAnimationValue(from: number, to: number, progress: number, easing: UiAnimationEasing): number {
  return interpolateAnimationValue(from, to, animationProgress(easing, progress));
}
