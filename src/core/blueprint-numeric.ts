import { numericNodeDefinition, numericNodeDefinitions } from './blueprints/numeric-registry';
import type { BlueprintNumericType } from './blueprints/contracts';
export type { BlueprintNumericType } from './blueprints/contracts';

/** Same-source projections retained for existing core consumers. */
export const blueprintNumericCatalog = Object.freeze(Object.fromEntries(numericNodeDefinitions.map(item => [item.storedType, item.display])) as Record<BlueprintNumericType, { readonly name: string; readonly category: '状态与计算'; readonly hint: string }>);
export const blueprintRoundModes = numericNodeDefinition('round')!.selectFields[0].options as Readonly<{ nearest: string; floor: string; ceil: string; truncate: string }>;
export interface BlueprintNumericInput { readonly id: string; readonly name: string; readonly dataType: 'number' | 'boolean'; readonly defaultValue: number | boolean }
export const blueprintNumericInputs = Object.freeze(Object.fromEntries(numericNodeDefinitions.map(item => [item.storedType, Object.freeze(item.pins.filter(pin => pin.direction === 'input').map(pin => Object.freeze({ id: pin.id, name: pin.name, dataType: pin.dataType, defaultValue: pin.defaultValue! })))])) as Record<BlueprintNumericType, readonly BlueprintNumericInput[]>);
export function isBlueprintNumericType(type: string): type is BlueprintNumericType { return numericNodeDefinition(type) !== undefined; }
export function blueprintNumericOutputType(type: BlueprintNumericType): 'boolean' | 'number' { return numericNodeDefinition(type)!.pins.find(pin => pin.direction === 'output')!.dataType; }
export type BlueprintNumericResult = { ok: true; value: number | boolean } | { ok: false; message: string };

/** Read each input exactly once, in pin order; inspection must not resample values. */
export function evaluateBlueprintNumeric(type: BlueprintNumericType, input: (pin: string) => unknown, mode: unknown = 'nearest'): BlueprintNumericResult {
  if (!isBlueprintNumericType(type)) return { ok: false, message: `未知数值操作：${String(type)}。` };
  const values: Record<string, number | boolean> = {};
  for (const pin of blueprintNumericInputs[type]) {
    const value = input(pin.id);
    if (typeof value !== pin.dataType || typeof value === 'number' && !Number.isFinite(value)) return { ok: false, message: '“' + pin.name + '”需要有效的' + (pin.dataType === 'number' ? '有限数值。' : '开关值（是或否）。') };
    values[pin.id] = value as number | boolean;
  }
  const n = (id: string) => values[id] as number;
  const between = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  if ((type === 'clamp' || type === 'inRange') && n('min') > n('max')) return { ok: false, message: '最小值不能大于最大值。' };
  let result: number | boolean;
  switch (type) {
    case 'clamp': result = between(n('value'), n('min'), n('max')); break;
    case 'abs': result = Math.abs(n('value')); break;
    case 'round': {
      const value = n('value');
      if (mode === 'nearest') {
        // Adding .5 first loses the fractional boundary near .5 and changes
        // already-integral odd values above 2^52. Split the magnitude instead.
        const magnitude = Math.abs(value), whole = Math.floor(magnitude);
        result = (value < 0 ? -1 : 1) * (whole + (magnitude - whole >= .5 ? 1 : 0));
      }
      else if (mode === 'floor') result = Math.floor(value);
      else if (mode === 'ceil') result = Math.ceil(value);
      else if (mode === 'truncate') result = Math.trunc(value);
      else return { ok: false, message: '请选择有效的取整方式。' };
      break;
    }
    case 'inRange': result = (values.includeMin ? n('value') >= n('min') : n('value') > n('min')) && (values.includeMax ? n('value') <= n('max') : n('value') < n('max')); break;
    case 'nearlyEqual':
      if (n('tolerance') < 0) return { ok: false, message: '允许误差不能是负数。' };
      result = Math.abs(n('a') - n('b')) <= n('tolerance'); break;
    case 'mapRange': {
      const span = n('inputMax') - n('inputMin');
      if (span === 0) return { ok: false, message: '输入起点和终点不能相等。' };
      const offset = n('value') - n('inputMin');
      if (!Number.isFinite(span) || !Number.isFinite(offset)) return { ok: false, message: '映射区间计算超出有限数值范围。' };
      let alpha = offset / span;
      if (values.clamp) alpha = between(alpha, 0, 1);
      result = n('outputMin') * (1 - alpha) + n('outputMax') * alpha; break;
    }
    case 'lerp': {
      const alpha = values.clampAlpha ? between(n('alpha'), 0, 1) : n('alpha');
      result = n('a') * (1 - alpha) + n('b') * alpha; break;
    }
  }
  return typeof result === 'number' && !Number.isFinite(result) ? { ok: false, message: '计算结果超出有限数值范围。' } : { ok: true, value: result === 0 ? 0 : result };
}
