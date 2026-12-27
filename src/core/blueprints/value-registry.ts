import { blueprintLogicCatalog, type BlueprintLogicType } from '../blueprint-logic';
import type { BlueprintNumericType } from './contracts';
import { numericNodeDefinitions } from './numeric-registry';
import { blueprintTypesCompatible, type BlueprintPinType } from './pin-contracts';

type FixedValueType = BlueprintLogicType | 'math' | 'compare' | 'formatText' | 'select';
type ValuePinType = Extract<BlueprintPinType, 'number' | 'boolean' | 'string' | 'any'>;
type Scalar = number | boolean | string;
interface ValuePin {
  readonly id: string;
  readonly name: string;
  readonly direction: 'input' | 'output';
  readonly dataType: ValuePinType;
  readonly required: boolean;
  readonly defaultValue?: Scalar;
}

interface ValueNodeDefinition {
  readonly storedType: FixedValueType | BlueprintNumericType;
  readonly pins: readonly ValuePin[];
  readonly propertyDefaults: Readonly<Record<string, Scalar>>;
  readonly wireInput?: string;
}

const input = (id: string, name: string, dataType: ValuePinType, defaultValue: Scalar): ValuePin =>
  Object.freeze({ id, name, direction: 'input', dataType, required: false, defaultValue });
const output = (id: string, name: string, dataType: ValuePinType): ValuePin =>
  Object.freeze({ id, name, direction: 'output', dataType, required: false });

function fixed(storedType: FixedValueType, pins: ValuePin[], propertyDefaults: Record<string, Scalar> = {}, wireInput?: string): ValueNodeDefinition {
  return Object.freeze({ storedType, pins: Object.freeze(pins), propertyDefaults: Object.freeze(propertyDefaults), wireInput });
}

const logicTypes = Object.keys(blueprintLogicCatalog) as BlueprintLogicType[];
export const valueNodeDefinitions: readonly ValueNodeDefinition[] = Object.freeze([
  fixed('math', [input('a', '第一个数', 'number', 0), input('b', '第二个数', 'number', 0), output('result', '结果', 'number')], { operation: 'add' }, 'a'),
  fixed('compare', [input('a', '第一个值', 'number', 0), input('b', '第二个值', 'number', 0), output('result', '是否满足', 'boolean')], { operator: 'eq' }),
  fixed('formatText', [input('format', '格式', 'string', '{value}'), input('value', '输入值', 'any', 0), output('text', '文字', 'string')], {}, 'value'),
  fixed('select', [input('condition', '条件', 'boolean', false), input('true_value', '满足时的值', 'any', ''), input('false_value', '不满足时的值', 'any', ''), output('result', '选中的值', 'any')]),
  ...logicTypes.map(type => fixed(type, [input('a', type === 'not' ? '条件' : '条件 A', 'boolean', false),
    ...(type === 'not' ? [] : [input('b', '条件 B', 'boolean', false)]), output('result', '结果', 'boolean')], {}, 'a')),
  ...numericNodeDefinitions,
]);

const byType = new Map<string, ValueNodeDefinition>();
for (const definition of valueNodeDefinitions) {
  const { storedType, pins, wireInput } = definition;
  if (byType.has(storedType) || new Set(pins.map(pin => pin.id)).size !== pins.length) throw new Error(`计算节点或引脚标识重复：${storedType}。`);
  if (pins.filter(pin => pin.direction === 'output').length !== 1 || wireInput && !pins.some(pin => pin.direction === 'input' && pin.id === wireInput)) {
    throw new Error(`计算节点的输入或结果声明无效：${storedType}。`);
  }
  byType.set(storedType, definition);
}

export function valueNodeDefinition(type: string) {
  return byType.get(type);
}

export function isBlueprintCalculation(type: string) {
  return byType.has(type) || type === 'selectByKey' || type === 'makeUiTransform';
}

export function valuePinContractType(type: string, pin: ValuePin) {
  return pin.dataType === 'any' || type === 'compare' && pin.direction === 'input' ? undefined : pin.dataType;
}

export function dataWireDefinitions(from: BlueprintPinType, to: BlueprintPinType) {
  if (from === 'any' || !blueprintTypesCompatible(from, to)) return [];
  return valueNodeDefinitions.filter(({ pins, wireInput }) => {
    const inputPin = pins.find(pin => pin.id === wireInput);
    return inputPin && blueprintTypesCompatible(from, inputPin.dataType)
      && pins.some(pin => pin.direction === 'output' && pin.dataType === from);
  });
}
