import type { IrDataType } from './ir';

type StageInputs = Readonly<Record<string, 'character' | 'string' | 'number' | 'boolean'>>;

const timing = { duration: 'number', wait: 'boolean' } as const;
const actions = new Map<string, StageInputs>([
  ['showCharacter', Object.freeze({
    characterId: 'character', expressionId: 'string', instanceId: 'string', lifetime: 'string', hideOthers: 'boolean',
    presetId: 'string', framingId: 'string', useDefaultFraming: 'boolean',
    x: 'number', y: 'number', scale: 'number', rotation: 'number', layer: 'number', ...timing,
  })],
  ['hideCharacter', Object.freeze({ characterId: 'character', instanceId: 'string', ...timing })],
  ['camera', Object.freeze({ x: 'number', y: 'number', zoom: 'number', rotation: 'number', ...timing })],
  ['shake', Object.freeze({ direction: 'string', duration: 'number', amplitude: 'number', wait: 'boolean' })],
]);

export function godotStageInputs(type: string) {
  return actions.get(type);
}

export function godotStageInputTypes() {
  const fields: Record<string, string> = {};
  for (const inputs of actions.values()) for (const [key, type] of Object.entries(inputs)) {
    if (fields[key] && fields[key] !== type) throw new Error('舞台节点的同名引脚类型不一致：' + key);
    fields[key] = type;
  }
  return fields;
}

export function validGodotStageValue(dataType: IrDataType, value: unknown): boolean {
  if (dataType === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (dataType === 'boolean') return typeof value === 'boolean';
  return (dataType === 'string' || dataType === 'character') && typeof value === 'string';
}
