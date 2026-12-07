import type { TextAnimation, VisualObject, VisualTransitions } from './model';
import { defaultEntranceTime, defaultExitTime, defaultExitTotal, defaultLoopSpeed, defaultLoopStrength } from './text-presentation';
import { entranceAnimations, exitAnimations, fullAnimation, textEasingNames, textOrderNames } from './text-animation';
import { visualTransitionNames } from './visual-transitions';

export const visualClipLabels = { x: '裁切横向位置', y: '裁切纵向位置', width: '裁切宽度', height: '裁切高度' } as const;
export const dissolveFieldLabels = { start: '消散开始 秒', end: '消散结束 秒', from: '起始遮罩强度', to: '结束遮罩强度' } as const;
export const motionFieldLabels = { duration: '逐字显示时长（秒）', cps: '每秒字数', entranceTime: '每个字入场时间（秒）', exitTotal: '退场总时长（秒）', exitTime: '每个字退场时间（秒）', loopStrength: '持续效果幅度', loopSpeed: '每秒次数' } as const;

export function addVisualScalarInputs(object: VisualObject, add: (key: string, label: string, type: 'number' | 'string' | 'boolean', value: number | string | boolean, path?: (string | number)[]) => void) {
  if (object.content === 'video' || object.content === 'image') add('imageFit', object.content === 'image' ? '图片适配' : '视频适配', 'string', object.imageFit ?? 'stretch');
  if (object.content === 'image') add('imageAlign', '图片垂直对齐', 'string', object.imageAlign ?? 'center');
  if (object.content === 'text' || object.glyphParticles?.source === 'text') {
    if (!object.textAlign) add('textAlign', '文字水平对齐', 'string', 'center');
    if (!object.textVerticalAlign) add('textVerticalAlign', '文字垂直对齐', 'string', 'center');
    if (object.textClip) for (const key of Object.keys(visualClipLabels) as (keyof typeof visualClipLabels)[]) add('textClip_' + key, visualClipLabels[key], 'number', object.textClip[key], ['textClip', key]);
  }
  if (object.dissolve) for (const key of Object.keys(dissolveFieldLabels) as (keyof typeof dissolveFieldLabels)[]) add('dissolve_' + key, dissolveFieldLabels[key], 'number', object.dissolve[key], ['dissolve', key]);
  if (object.content === 'image' && object.ripple) {
    add('ripple_strength', '波动强度', 'number', object.ripple.strength, ['ripple', 'strength']);
    add('ripple_speed', '波动速度', 'number', object.ripple.speed, ['ripple', 'speed']);
  }
  const motion = object.textMotion;
  if (object.content !== 'text' || !motion) return;
  const number = (key: keyof typeof motionFieldLabels, fallback: number) => add('textMotion_' + key, motionFieldLabels[key], 'number', motion[key] ?? fallback, ['textMotion', key]);
  if (motion.speed === 'duration') number('duration', 1);
  if (motion.speed === 'cps') number('cps', 20);
  if (motion.entrance && motion.entrance !== 'none') number('entranceTime', defaultEntranceTime[motion.entrance]);
  if (motion.exit && motion.exit !== 'none') { number('exitTime', defaultExitTime); number('exitTotal', defaultExitTotal); }
  if (motion.loop && motion.loop !== 'none') number('loopStrength', defaultLoopStrength[motion.loop]);
  if (motion.loop === 'wave' || motion.loop === 'pulse') number('loopSpeed', defaultLoopSpeed[motion.loop]);
  const labels = { x: '横向位移', y: '纵向位移', scale: '缩放', rotation: '旋转角度', opacity: '不透明度', flip: '水平翻转', easing: '运动曲线', order: '顺序' };
  for (const phase of ['entrance', 'exit'] as const) {
    const name = motion[phase];
    if (!name || name === 'none') continue;
    const entering = phase === 'entrance', property = entering ? 'entranceAnimation' : 'exitAnimation';
    const full = fullAnimation(entering ? entranceAnimations : exitAnimations, name, motion[property]);
    for (const key of Object.keys(labels) as (keyof TextAnimation)[]) {
      const value = full[key];
      add(`textMotion_${property}_${key}`, (entering ? '入场' : '退场') + labels[key], typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string', value, ['textMotion', property, key]);
    }
  }
}

export function visualEffectCurveForField(key: string) {
  if (key.startsWith('dissolve_')) return 'dissolveStrength';
  if (key === 'ripple_strength') return 'rippleStrength';
  if (key === 'ripple_speed') return 'rippleSpeed';
}

/** Curves whose samples represent the same numeric value as a bound field.
 * Timing fields such as dissolve start/end only change sampling time. */
export function visualEffectValueCurveForField(key: string) {
  if (key === 'dissolve_from' || key === 'dissolve_to') return 'dissolveStrength' as const;
  if (key === 'ripple_strength') return 'rippleStrength' as const;
  if (key === 'ripple_speed') return 'rippleSpeed' as const;
}

export function visualEffectVariableBlockReason(object: VisualObject, key: string, requestedMode?: 'add' | 'fixed') {
  if (key.startsWith('transition_')) {
    const [, phase, property] = key.split('_');
    const rule = object.visualTransitions?.[phase as keyof VisualTransitions];
    if (!rule && phase === 'replace' && object.visualTransitions?.enter) return '当前沿用入场过渡，请先单独设置替换方式。';
    if (property === 'duration' && (!rule || rule.mode === 'none')) return '请先选择非立即的过渡方式。';
  }
  const curveKey = visualEffectValueCurveForField(key);
  if (curveKey && object.curves?.[curveKey]?.length && !requestedMode) return '当前属性已有独立曲线，请先选择叠加或固定模式。';
}

export function prepareVisualScalarVariable(object: VisualObject, path: readonly (string | number)[]) {
  if (path[0] !== 'visualTransitions') return;
  const phase = path[1] as keyof VisualTransitions;
  if (object.visualTransitions?.[phase]) return;
  const inherited = phase === 'replace' && object.visualTransitions?.enter;
  object.visualTransitions = { ...object.visualTransitions, [phase]: inherited ? { ...inherited } : { mode: 'none', duration: .5 } };
}

const verticalChoices = { top: '顶部', center: '居中', bottom: '底部' };
const fitChoices = { stretch: '拉伸填满', contain: '完整显示', cover: '等比铺满' };
const horizontalChoices = { left: '左对齐', center: '居中', right: '右对齐' };
function localPath(path: readonly (string | number)[]) {
  let offset = 0;
  while (path[offset] === 'children') offset += 2;
  return path.slice(offset);
}

export function visualScalarChoices(path: readonly (string | number)[]): Record<string, string> | undefined {
  const [group, , property] = localPath(path);
  if (group === 'imageFit') return fitChoices;
  if (group === 'imageAlign' || group === 'textVerticalAlign') return verticalChoices;
  if (group === 'textAlign') return horizontalChoices;
  if (group === 'visualTransitions' && property === 'mode') return visualTransitionNames;
  if (group === 'textMotion' && property === 'easing') return textEasingNames;
  if (group === 'textMotion' && property === 'order') return textOrderNames;
}

export function visualScalarNumberSettings(path: readonly (string | number)[]): { min?: number; max?: number; step?: number; positive?: boolean; factor?: number; unit?: string } | undefined {
  const [group, field, property] = localPath(path);
  if (group === 'textClip') return { min: field === 'width' || field === 'height' ? 0 : undefined, step: 1, factor: 100, unit: '%' };
  if (group === 'visualTransitions' && property === 'duration' || group === 'dissolve' && (field === 'start' || field === 'end')) return { min: 0, step: .1, unit: '秒' };
  if (group === 'dissolve') return { min: -1, max: 1, step: .1 };
  if (group === 'ripple') return field === 'strength' ? { min: 0, max: 1, step: .001 } : { step: .1 };
  if (group === 'textMotion' && property !== undefined) {
    if (property === 'opacity') return { min: 0, max: 100, step: 1, factor: 100, unit: '%' };
    if (property === 'scale') return { step: 1, factor: 100, unit: '%' };
    if (property === 'rotation' || property === 'x' || property === 'y') return { step: 1 };
    return;
  }
  if (group === 'textMotion') return { min: 0, positive: ['duration', 'cps', 'exitTotal', 'loopSpeed'].includes(String(field)), step: field === 'cps' || field === 'loopStrength' ? 1 : .05 };
  if (group === 'textEffects' && typeof field === 'string' && !field.endsWith('Color')) return { min: field === 'shadowX' || field === 'shadowY' ? undefined : 0, max: field.endsWith('Opacity') ? 1 : undefined, step: field.endsWith('Opacity') ? .1 : 1 };
}
