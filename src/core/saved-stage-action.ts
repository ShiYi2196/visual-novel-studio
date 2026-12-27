import { actionSchema, type StageAction, type VariableValue } from './model';
import { applyAudioClipInputs, audioClipFields } from './audio-clip';
import { applyVisualInputs, visualInputFields } from './visual-object';

export function resolveSavedStageAction(raw: string, overrides: Readonly<Record<string, unknown>>, dynamicKeys: ReadonlySet<string> = new Set()): StageAction {
  const parsed = actionSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error('保存的演出与当前动作结构不符。');
  const action = parsed.data;
  const keys = new Set([...Object.keys(overrides), ...dynamicKeys]);
  if (action.kind !== 'visual' && action.kind !== 'audioClip') {
    if (keys.size) throw new Error('此保存演出不支持参数覆盖引脚。');
    return action;
  }
  const prefix = action.kind === 'visual' ? 'object_' : 'clip_';
  const fields = action.kind === 'visual' ? visualInputFields(action) : audioClipFields(action);
  const byKey = new Map(fields.map(field => [prefix + field.key, field] as const));
  const values: Record<string, VariableValue> = Object.create(null);
  for (const key of keys) {
    const field = byKey.get(key);
    if (!field) throw new Error(`保存的${action.kind === 'visual' ? '视觉演出' : '音频片段'}包含无效参数引脚：${key}。`);
    if (!Object.hasOwn(overrides, key)) continue;
    const value = overrides[key];
    const valid = field.type === 'number' ? typeof value === 'number' && Number.isFinite(value)
      : field.type === 'boolean' ? typeof value === 'boolean' : typeof value === 'string';
    if (!valid) throw new Error(`保存演出的参数类型不符：${key}。`);
    values[field.key] = value as VariableValue;
  }
  const resolved = actionSchema.safeParse(action.kind === 'visual' ? applyVisualInputs(action, values) : applyAudioClipInputs(action, values));
  if (!resolved.success) throw new Error('保存的演出参数超出允许范围。');
  return resolved.data;
}
