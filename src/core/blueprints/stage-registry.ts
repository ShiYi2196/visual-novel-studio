import {
  stageDeclarations, type BlueprintStageType, type StageAssetInput, type StageDeclaration, type StageInput,
} from './stage-contracts';

type StagePin = {
  readonly id: string;
  readonly name: string;
  readonly dataType: 'exec' | StageInput['dataType'];
  readonly direction: 'input' | 'output';
  readonly required: false;
  readonly defaultValue?: boolean | number;
};

export type StageNodeDefinition = StageDeclaration & {
  readonly pins: readonly StagePin[];
  readonly propertyDefaults: Readonly<Record<string, string | number | boolean>>;
  readonly presentation: { readonly family: 'action'; readonly compact: false };
};

const execIn: StagePin = Object.freeze({ id: 'exec_in', name: '执行', direction: 'input', dataType: 'exec', required: false });
const execOut: StagePin = Object.freeze({ id: 'exec_out', name: '完成', direction: 'output', dataType: 'exec', required: false });
const presentation = Object.freeze({ family: 'action', compact: false } as const);

export function validStageScalar(input: Exclude<StageInput, StageAssetInput>, value: unknown): boolean {
  if (input.dataType === 'boolean') return typeof value === 'boolean';
  const { range } = input;
  return typeof value === 'number' && Number.isFinite(value) && value >= range.min && (!('max' in range) || value <= range.max);
}

function defineStageNode(declaration: StageDeclaration): StageNodeDefinition {
  const { storedType, route, inputs } = declaration;
  const properties: Record<string, string | number | boolean> = {};
  const pins: StagePin[] = [execIn];
  if ('select' in route) {
    const { id, initial, defaultValue, options } = route.select;
    if (!Object.hasOwn(options, initial) || !Object.hasOwn(options, defaultValue)) throw new Error(`演出选项默认值无效：${storedType}.${id}。`);
    properties[id] = initial;
  }
  for (const input of inputs) {
    const { id, name, dataType } = input;
    if (pins.some(pin => pin.id === id) || id === execOut.id || Object.hasOwn(properties, id)) throw new Error(`演出引脚重复：${storedType}.${id}。`);
    const pin = { id, name, direction: 'input', dataType, required: false } as const;
    if (input.dataType === 'asset') {
      pins.push(Object.freeze(pin));
    } else {
      if (!validStageScalar(input, input.defaultValue)) throw new Error(`演出引脚默认值无效：${storedType}.${id}。`);
      if (input.store) properties[id] = input.defaultValue;
      pins.push(Object.freeze({ ...pin, defaultValue: input.defaultValue }));
    }
  }
  pins.push(execOut);
  return Object.freeze({ ...declaration, pins: Object.freeze(pins), propertyDefaults: Object.freeze(properties), presentation });
}

function catalog<Group extends readonly StageDeclaration[]>(group: Group) {
  return Object.freeze(Object.fromEntries(group.map(item => [item.storedType, item.display])) as Record<Group[number]['storedType'], StageDeclaration['display']>);
}

export const stageCatalog = Object.freeze({
  background: catalog(stageDeclarations.background), playback: catalog(stageDeclarations.playback), controls: catalog(stageDeclarations.controls),
});
export const stageNodeDefinitions: readonly StageNodeDefinition[] = Object.freeze(Object.values(stageDeclarations).flat().map(defineStageNode));
const definitions = new Map<string, StageNodeDefinition>();
for (const definition of stageNodeDefinitions) {
  if (definitions.has(definition.storedType)) throw new Error(`演出节点定义重复：${definition.storedType}。`);
  definitions.set(definition.storedType, definition);
}

export function stageNodeDefinition(type: string): StageNodeDefinition | undefined {
  return definitions.get(type);
}

export function stageAssetInput(type: string, pinId?: string): StageAssetInput | undefined {
  return stageNodeDefinition(type)?.inputs.find((input): input is StageAssetInput => input.dataType === 'asset' && (pinId === undefined || input.id === pinId));
}

export function stageInputDefault<Value>(type: string, properties: Readonly<Record<string, unknown>>, pinId: string, stored: Value): Value | number {
  const wait = stageNodeDefinition(type)?.wait;
  if (wait?.kind === 'transition' && pinId === wait.duration.id) return properties.transition === 'fade' ? wait.duration.fadeSeconds : wait.duration.defaultValue;
  return stored;
}

export function stagePinProblems(definition: StageNodeDefinition, pins: readonly { readonly id: string; readonly direction: 'input' | 'output'; readonly dataType: string; readonly required?: boolean }[]) {
  const problems: { code: 'missingPin' | 'pinContractMismatch'; pinId: string; message: string }[] = [];
  for (const expected of definition.pins) {
    const pin = pins.find(item => item.id === expected.id);
    if (!pin) problems.push({ code: 'missingPin', pinId: expected.id, message: `缺少声明引脚：${expected.id}。` });
    else if (pin.direction !== expected.direction || pin.dataType !== expected.dataType) problems.push({ code: 'pinContractMismatch', pinId: expected.id, message: `引脚方向或类型不符合当前节点契约：${expected.id}。` });
  }
  for (const pin of pins) if (!definition.pins.some(expected => expected.id === pin.id)) {
    const retained = 'retainedPins' in definition && definition.retainedPins.find(expected => expected.id === pin.id);
    if (!retained) problems.push({ code: 'pinContractMismatch', pinId: pin.id, message: `演出节点包含未声明的引脚：${pin.id}。` });
    else if (pin.direction !== retained.direction || pin.dataType !== retained.dataType || (pin.required ?? false) !== retained.required) {
      problems.push({ code: 'pinContractMismatch', pinId: pin.id, message: `保留引脚的方向、类型或必填状态不符合当前节点契约：${pin.id}。` });
    }
  }
  return problems;
}

function sameDeclaration(candidate: unknown, expected: unknown): boolean {
  if (!expected || typeof expected !== 'object') return Object.is(candidate, expected);
  if (!candidate || typeof candidate !== 'object' || Object.getPrototypeOf(candidate) !== Object.getPrototypeOf(expected) || Array.isArray(candidate) !== Array.isArray(expected)) return false;
  const keys = Reflect.ownKeys(expected);
  if (keys.length !== Reflect.ownKeys(candidate).length) return false;
  return keys.every(key => {
    const field = Object.getOwnPropertyDescriptor(candidate, key);
    return field && Object.hasOwn(field, 'value') && sameDeclaration(field.value, Reflect.get(expected, key));
  });
}

export function validateStageNodeDefinitions(candidates: unknown): void {
  if (!Array.isArray(candidates) || Object.getPrototypeOf(candidates) !== Array.prototype || Reflect.ownKeys(candidates).length !== candidates.length + 1) throw new Error('演出定义必须是纯数据数组。');
  const seen = new Set<BlueprintStageType>();
  for (let index = 0; index < candidates.length; index++) {
    const candidate: unknown = Object.getOwnPropertyDescriptor(candidates, index)?.value;
    const type: unknown = candidate && typeof candidate === 'object' && Object.getOwnPropertyDescriptor(candidate, 'storedType')?.value;
    const expected = typeof type === 'string' && stageNodeDefinition(type);
    if (!expected) throw new Error('未知演出节点或非法定义。');
    if (seen.has(expected.storedType)) throw new Error(`演出节点定义重复：${expected.storedType}。`);
    if (!sameDeclaration(candidate, expected)) throw new Error(`演出节点契约不匹配：${expected.storedType}。`);
    seen.add(expected.storedType);
  }
  for (const definition of stageNodeDefinitions) if (!seen.has(definition.storedType)) throw new Error(`缺少演出节点定义：${definition.storedType}。`);
}
