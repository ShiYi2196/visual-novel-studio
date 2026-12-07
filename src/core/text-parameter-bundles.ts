import type { CommandParameter, CommandSignature } from './command-parameters';
import { argumentText, argumentTokens, bindArguments } from './text-arguments';
import type { TextCompletion } from './text-completion';

export interface CommandParameterBundle {
  id: string;
  name: string;
  fields: string[];
  animation?: string;
}
export interface TextParameterBundle extends Omit<CommandParameterBundle, 'fields'> {
  fields: { parameter: CommandParameter; value: string; choices: TextCompletion[] }[];
  signature: CommandSignature;
  line: string;
  start: number;
  end: number;
  problem?: string;
}

export function commandParameterBundles(signature: CommandSignature): CommandParameterBundle[] {
  const bundles: CommandParameterBundle[] = [];
  const available = new Set(signature.parameters.map(field => field.name));
  const add = (id: string, name: string, fields: string[], animation?: string) => {
    const present = fields.filter(field => available.has(field));
    if (present.length > 1) bundles.push({ id, name, fields: present, ...(animation ? { animation } : {}) });
  };
  if (signature.name === '显示角色') {
    for (const phase of ['入场', '更新', '离场']) add(phase, phase, [phase + '过渡', phase + '秒数', phase + '动画', phase + '动画关系', phase + '动画秒数', phase + '动画幅度'], phase === '更新' ? undefined : phase + '动画');
  } else if (signature.name === '隐藏角色') add('离场', '离场', ['转场', '时长', '离场动画', '离场动画关系', '离场动画秒数', '离场动画幅度'], '离场动画');
  else if (['显示图片', '显示视频', '显示文字', '隐藏对象'].includes(signature.name)) {
    for (const phase of ['入场', '离场', '替换']) add(phase, phase, [phase + '过渡', phase + '秒数']);
  } else if (signature.name === '文字演出') {
    for (const phase of ['入场', '退场']) add(phase, phase, signature.parameters.filter(field => field.name.startsWith(phase)).map(field => field.name));
  }
  return bundles;
}

export function parameterBundleBindings(line: string, signature: CommandSignature) {
  const colon = line.search(/[:：]/);
  if (colon < 0 || /[\r\n]/.test(line)) throw new Error('无法定位当前指令，请重新选择参数。');
  argumentTokens(line.slice(colon + 1));
  const binding = bindArguments(line.slice(colon + 1), signature.parameters, true);
  const seen = new Set<number>();
  for (const { token, index } of binding.bindings) {
    if (!token.raw && token.name === undefined) continue;
    if (index < 0 || index >= signature.parameters.length || seen.has(index)) throw new Error('请先修正未识别或重复的参数，再编辑这一组。');
    seen.add(index);
  }
  return { colon, ...binding };
}

export function textParameterBundleEdit(bundle: TextParameterBundle, values: Record<string, string>): TextCompletion {
  const binding = parameterBundleBindings(bundle.line, bundle.signature);
  const fields = new Map(bundle.fields.map(field => [field.parameter.name, field.parameter]));
  const parts = binding.bindings.flatMap(({ token, index }) => {
    const name = bundle.signature.parameters[index]?.name;
    if (!name || fields.has(name) || !token.raw && token.name === undefined) return [];
    return [`${token.name ?? name}=${token.raw}`];
  });
  for (const [name, parameter] of fields) {
    const raw = values[name]?.trim();
    if (!raw) continue;
    if (/[\r\n]/.test(raw)) throw new Error(`${name}不能包含换行。`);
    const tokens = argumentTokens(raw);
    if (tokens.length !== 1 || tokens[0].name !== undefined) throw new Error(`${name}的值格式不正确。`);
    const value = argumentText(raw);
    if (parameter.kind === 'number' && (!value.trim() || !Number.isFinite(Number(value)))) throw new Error(`${name}需要填写有效数值。`);
    if (parameter.kind === 'number' && /秒数|时长|时间/.test(name) && Number(value) < 0) throw new Error(`${name}不能小于 0。`);
    parts.push(`${name}=${raw}`);
  }
  if (bundle.animation && (!values[bundle.animation]?.trim() || argumentText(values[bundle.animation]) === '无') && [...fields.keys()].some(name => name !== bundle.animation && name.startsWith(bundle.animation!) && values[name]?.trim())) throw new Error('请先选择角色动画，再设置播放方式、时长和幅度。');
  const insertText = bundle.line.slice(0, binding.colon + 1) + parts.join('，');
  return { id: `bundle:${bundle.id}:confirm`, label: bundle.name, detail: '', kind: '参数组', insertText, replaceStart: bundle.start, replaceEnd: bundle.end, caretOffset: insertText.length, openParameters: true };
}
