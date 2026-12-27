import type { TextSpan, TextSpanStyle } from './model';

const quickFields = ['sizeScale', 'bold', 'italic', 'speed', 'entrance', 'entranceTime', 'loop', 'loopStrength', 'loopSpeed'] as const;
type QuickPatch = Pick<TextSpanStyle, typeof quickFields[number]>;

export const textSpanQuickStyles = [
  { name: '强调', patch: { sizeScale: 1.3, bold: true } },
  { name: '轻声', patch: { sizeScale: .85, italic: true } },
  { name: '放慢', patch: { speed: .5 } },
  { name: '淡入', patch: { entrance: 'fade', entranceTime: .3 } },
  { name: '轻颤', patch: { loop: 'shake', loopStrength: 1, loopSpeed: undefined } },
  { name: '去掉动画', patch: { entrance: 'none', entranceTime: undefined, loop: 'none', loopStrength: undefined, loopSpeed: undefined } },
] as const satisfies readonly { name: string; patch: QuickPatch }[];

export function mixedTextSpanQuickFields(shared: TextSpanStyle, selected: readonly TextSpan[]) {
  return new Set(quickFields.filter(field => shared[field] === undefined && selected.some(span => span.style[field] !== undefined)));
}

export function matchesTextSpanQuickStyle(shared: TextSpanStyle, patch: QuickPatch, mixed?: ReadonlySet<keyof QuickPatch>) {
  return quickFields.every(field => !(field in patch) || !mixed?.has(field) && shared[field] === patch[field]);
}
