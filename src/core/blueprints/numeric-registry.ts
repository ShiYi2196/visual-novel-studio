import {
  BLUEPRINT_NUMERIC_TYPES, isNumericSemanticVersion, numericSemanticVersion,
  type BlueprintExecutionProfile, type BlueprintNumericType, type NumericBindingHandler,
  type NumericNodeDefinition, type NumericPinMetadata, type NumericProfileBinding, type ValidatedNumericProfileBindings,
} from './contracts';

const number = (id: string, name: string, defaultValue = 0): NumericPinMetadata => ({ id, name, dataType: 'number', direction: 'input', required: false, defaultValue });
const boolean = (id: string, name: string, defaultValue = true): NumericPinMetadata => ({ id, name, dataType: 'boolean', direction: 'input', required: false, defaultValue });
/** Recursively freeze owned plain metadata, not caller-owned graph data. */
function freezeMetadata<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeMetadata(child);
    Object.freeze(value);
  }
  return value;
}
const roundOptions = { nearest: '四舍五入（半值远离零）', floor: '向下取整', ceil: '向上取整', truncate: '向零取整' };
const definition = (storedType: BlueprintNumericType, name: string, hint: string, inputs: readonly NumericPinMetadata[], outputType: 'number' | 'boolean' = 'number', extra: Pick<NumericNodeDefinition, 'propertyDefaults' | 'selectFields' | 'pinHints'> & Partial<Pick<NumericNodeDefinition, 'wireInput'>> = { propertyDefaults: {}, selectFields: [], pinHints: {} }): NumericNodeDefinition => freezeMetadata<NumericNodeDefinition>({
  id: `core.numeric.${storedType}`, storedType, contractVersion: 1, semanticVersion: numericSemanticVersion,
  display: { name, category: '状态与计算', hint },
  pins: [...inputs, { id: 'result', name: '结果', dataType: outputType, direction: 'output', required: false }],
  wireInput: 'value', ...extra, pure: true, compact: true, contextCapabilities: [],
});
/** Closed built-in definitions. No runtime/model import and no external registration. */
export const numericNodeDefinitions: readonly NumericNodeDefinition[] = Object.freeze([
  definition('clamp', '限制范围（Clamp）', '把数值限制在最小值和最大值之间；上下限相等时输出该值，最小值不能大于最大值。', [number('value', '数值'), number('min', '最小值'), number('max', '最大值', 1)]),
  definition('abs', '绝对值（Abs）', '去掉数值的负号，不修改来源值。', [number('value', '数值')]),
  definition('round', '取整（Round）', '选择四舍五入、向下、向上或向零取整。四舍五入的半值远离零，例如 1.5 → 2、−1.5 → −2。', [number('value', '数值')], 'number', { propertyDefaults: { mode: 'nearest' }, selectFields: [{ id: 'mode', label: '取整方式', options: roundOptions, defaultValue: 'nearest' }], pinHints: {} }),
  definition('inRange', '范围判断（In Range）', '判断数值是否在上下限之间，可分别选择是否包含两个边界。最小值不能大于最大值。', [number('value', '数值'), number('min', '最小值'), number('max', '最大值', 1), boolean('includeMin', '包含最小值'), boolean('includeMax', '包含最大值')], 'boolean'),
  definition('nearlyEqual', '近似相等（Nearly Equal）', '两个数相差不超过允许误差时输出是；误差是非负绝对数值，不是百分比。', [number('a', '数值 A'), number('b', '数值 B'), number('tolerance', '允许误差', .0001)], 'boolean', { wireInput: 'a', propertyDefaults: {}, selectFields: [], pinHints: { tolerance: { min: 0, step: 'any' } } }),
  definition('mapRange', '数值映射（Map Range）', '把输入区间线性映射到输出区间；支持反向区间，输入两端不能相等。可限制在输入区间内，或允许区间外推。', [number('value', '数值'), number('inputMin', '输入起点'), number('inputMax', '输入终点', 1), number('outputMin', '输出起点'), number('outputMax', '输出终点', 1), boolean('clamp', '限制输入范围')]),
  definition('lerp', '数值插值（Lerp）', '按比例在起点与终点之间取值；0 为起点、1 为终点。可限制比例到 0～1，或允许外推。', [number('a', '起点'), number('b', '终点', 1), number('alpha', '比例', .5), boolean('clampAlpha', '限制比例到 0～1')], 'number', { wireInput: 'a', propertyDefaults: {}, selectFields: [], pinHints: { alpha: { unit: '比例', step: .01 } } }),
]);
// A private lookup is never exposed; frozen definitions cannot change its meaning.
const definitionLookup = new Map<string, NumericNodeDefinition>(numericNodeDefinitions.map(item => [item.storedType, item]));
export function numericNodeDefinition(storedType: string): NumericNodeDefinition | undefined { return definitionLookup.get(storedType); }
export const blueprintNumericTypes = BLUEPRINT_NUMERIC_TYPES;

const profiles: readonly BlueprintExecutionProfile[] = ['preview-flow', 'preview-component-transaction', 'godot-flow', 'godot-component-transaction'];
const prototypeKeys = new Set(['__proto__', 'constructor', 'prototype']);
function rejectPrototypeKeys(value: object): void {
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype && prototype !== Array.prototype) throw new Error('数值绑定包含非法原型。');
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key === 'string' && prototypeKeys.has(key))) throw new Error('数值绑定包含非法原型键。');
  if (keys.some(key => { const descriptor = Object.getOwnPropertyDescriptor(value, key)!; return !Object.hasOwn(descriptor, 'value'); })) throw new Error('数值绑定必须是纯数据，不能包含访问器。');
}
function validateIdentity(definitions: readonly NumericNodeDefinition[]): Map<string, NumericNodeDefinition> {
  if (!Array.isArray(definitions)) throw new Error('数值定义必须是完整的数组。');
  rejectPrototypeKeys(definitions);
  const result = new Map<string, NumericNodeDefinition>();
  for (const item of definitions) {
    if (!item || typeof item !== 'object') throw new Error('数值定义无效。');
    rejectPrototypeKeys(item);
    if (!definitionLookup.has(item.storedType)) throw new Error(`未知数值操作：${String(item.storedType)}。`);
    if (result.has(item.storedType)) throw new Error(`数值定义重复：${item.storedType}。`);
    if (!item.semanticVersion || typeof item.semanticVersion !== 'object') throw new Error('数值定义语义版本无效。');
    rejectPrototypeKeys(item.semanticVersion);
    if (item.id !== `core.numeric.${item.storedType}` || item.contractVersion !== 1 || !isNumericSemanticVersion(item.semanticVersion)) throw new Error(`数值定义身份或语义版本无效：${item.storedType}。`);
    result.set(item.storedType, item);
  }
  for (const type of BLUEPRINT_NUMERIC_TYPES) if (!result.has(type)) throw new Error(`缺少数值定义：${type}。`);
  return result;
}
/** Batch-validate actual adapter functions; never mutate candidates or install globals. */
export function createValidatedNumericProfileBindings<Handler extends NumericBindingHandler>(
  profile: BlueprintExecutionProfile,
  definitions: readonly NumericNodeDefinition[],
  bindings: readonly NumericProfileBinding<Handler>[],
): ValidatedNumericProfileBindings<Handler> {
  if (!profiles.includes(profile)) throw new Error(`未知数值执行 Profile：${String(profile)}。`);
  const definitionIndex = validateIdentity(definitions);
  if (!Array.isArray(bindings)) throw new Error(`${profile} 数值绑定必须是完整的数组。`);
  rejectPrototypeKeys(bindings);
  const index = new Map<string, NumericProfileBinding<Handler>>();
  for (const binding of bindings) {
    if (!binding || typeof binding !== 'object') throw new Error(`${profile} 数值节点绑定无效。`);
    rejectPrototypeKeys(binding);
    const item = definitionIndex.get(binding.storedType);
    if (!item) throw new Error(`${profile} 未知数值操作：${String(binding.storedType)}。`);
    if (index.has(binding.storedType)) throw new Error(`${profile} 数值绑定重复：${binding.storedType}。`);
    if (!binding.semanticVersion || typeof binding.semanticVersion !== 'object') throw new Error(`${profile} 数值绑定语义版本无效：${binding.storedType}。`);
    rejectPrototypeKeys(binding.semanticVersion);
    if (binding.definitionId !== item.id || binding.contractVersion !== item.contractVersion || !isNumericSemanticVersion(binding.semanticVersion) || binding.semanticVersion.id !== item.semanticVersion.id || binding.semanticVersion.version !== item.semanticVersion.version) throw new Error(`${profile} 数值绑定身份或语义版本不匹配：${binding.storedType}。`);
    if (typeof binding.handler !== 'function') throw new Error(`${profile} 数值绑定处理器必须是函数：${binding.storedType}。`);
    index.set(binding.storedType, Object.freeze({ storedType: binding.storedType, definitionId: binding.definitionId, contractVersion: binding.contractVersion, semanticVersion: numericSemanticVersion, handler: binding.handler }));
  }
  for (const type of BLUEPRINT_NUMERIC_TYPES) if (!index.has(type)) throw new Error(`${profile} 缺少数值节点绑定：${type}。`);
  const ordered = Object.freeze(BLUEPRINT_NUMERIC_TYPES.map(type => index.get(type)!));
  return Object.freeze({
    profile, bindings: ordered, storedTypes: Object.freeze(ordered.map(binding => binding.storedType)),
    get: (storedType: string) => index.get(storedType),
    require: (storedType: string, semanticVersion: import('./contracts').NumericSemanticVersion = numericSemanticVersion) => {
      if (!isNumericSemanticVersion(semanticVersion)) throw new Error(`${profile} 数值语义版本不匹配。`);
      const binding = index.get(storedType);
      if (!binding) throw new Error(`${profile} 缺少数值节点绑定或未知操作：${storedType}。`);
      return binding;
    },
  });
}
