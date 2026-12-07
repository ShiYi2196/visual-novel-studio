import { z } from 'zod';
import { argumentTokens, argumentValue } from './text-arguments';
import { textHeading, type TextHeadingKind } from './text-headings';
import { scanTextComments } from './text-comments';
import type { Project } from './model';

export const legacyHeadingParameters = ['流程图', '显示名称', '样式'] as const;
export const headingParameterNameSchema = z.string().min(1).max(80).refine(name => name === name.trim()
  && !/[\s=＝:：,，;；()（）\[\]{}"'\\\x00-\x1f]/u.test(name)
  && !['__proto__', 'prototype', 'constructor'].includes(name), '参数名不能包含空格、分隔符或保留名称。');
export const headingParameterValueSchema = z.union([z.string().max(4096), z.number().finite(), z.boolean()]);
export const headingParametersSchema = z.preprocess((input, context) => {
  if (input && typeof input === 'object' && ['__proto__', 'prototype', 'constructor'].some(name => Object.hasOwn(input, name))) {
    context.addIssue({ code: 'custom', message: '参数名不能使用保留名称。' });
    return z.NEVER;
  }
  return input;
}, z.record(headingParameterNameSchema, headingParameterValueSchema)
  .refine(value => Object.keys(value).length <= 128, '每个目录最多填写128项参数。')
  .refine(value => !legacyHeadingParameters.some(name => Object.hasOwn(value, name)), '旧流程图参数请保留在原有配置中。'));
export type HeadingParameterValue = z.infer<typeof headingParameterValueSchema>;
export type HeadingParameters = z.infer<typeof headingParametersSchema>;

export function readHeadingParameters(text: string): Record<string, HeadingParameterValue> {
  if (!text.trim()) return {};
  const entries: [string, HeadingParameterValue][] = [];
  const names = new Set<string>();
  const json: unknown = text.trim().startsWith('{') ? JSON.parse(text) : undefined;
  if (json !== undefined && (!json || typeof json !== 'object' || Array.isArray(json))) throw new Error('目录参数需要名称和值。');
  if (json !== undefined && Object.values(json as object).some(value => !headingParameterValueSchema.safeParse(value).success)) throw new Error('目录参数需要文字、有限数值或开关，文字最多4096字。');
  const tokens = json === undefined ? argumentTokens(text).map(token => {
    const colon = token.name === undefined && token.raw.match(/^([^：:]+)[：:]\s*(.+)$/);
    return colon ? { ...token, name: colon[1].trim(), raw: colon[2] } : token;
  }) : Object.entries(json as object).map(([name, value]) => ({ name, raw: JSON.stringify(value) }));
  for (const token of tokens) {
    if (!token.name && !token.raw) continue;
    if (!token.name || !headingParameterNameSchema.safeParse(token.name).success) throw new Error('目录参数格式为：名称=值；名称不能包含空格、分隔符或保留名称。');
    if (names.has(token.name)) throw new Error(`参数“${token.name}”重复填写。`);
    if (!token.raw) throw new Error(`请填写参数“${token.name}”的值。`);
    const value = headingParameterValueSchema.safeParse(argumentValue(token.raw));
    if (!value.success) throw new Error(`参数“${token.name}”需要文字、有限数值或开关，文字最多4096字。`);
    names.add(token.name); entries.push([token.name, value.data]);
  }
  if (entries.length > 131) throw new Error('每个目录最多填写128项自定义参数。');
  return Object.fromEntries(entries);
}

const textFormats = new Map<string, boolean>();
export function textUsesHeadingParameters(source: string): boolean {
  const cached = textFormats.get(source);
  if (cached !== undefined) return cached;
  const result = scanTextComments(source).masked.split('\n').some(line => {
    const heading = textHeading(line);
    if (!heading?.parameters) return false;
    try { return Object.keys(readHeadingParameters(line.slice(heading.parameters.start, heading.parameters.end))).some(name => !(legacyHeadingParameters as readonly string[]).includes(name)); }
    catch { return false; }
  });
  if (textFormats.size >= 4) textFormats.delete(textFormats.keys().next().value!);
  textFormats.set(source, result);
  return result;
}

export interface HeadingParameterHint { name: string; values: HeadingParameterValue[] }
const catalogues = new WeakMap<readonly object[], HeadingParameterHint[]>();
function collectionHints(owners: readonly { headingParameters?: HeadingParameters }[]): HeadingParameterHint[] {
  const cached = catalogues.get(owners);
  if (cached) return cached;
  const fields = new Map<string, HeadingParameterValue[]>();
  for (const owner of owners) for (const [name, value] of Object.entries(owner.headingParameters ?? {})) {
    if (!fields.has(name)) fields.set(name, []);
    const values = fields.get(name)!;
    if (values.length < 40 && !values.some(item => Object.is(item, value))) values.push(value);
  }
  const result = [...fields].map(([name, values]) => ({ name, values }));
  catalogues.set(owners, result);
  return result;
}

const combined = new WeakMap<Project['chapters'], WeakMap<Project['scenes'], WeakMap<Project['nodes'], Map<TextHeadingKind, HeadingParameterHint[]>>>>();
export function storyHeadingParameterHints(project: Pick<Project, 'chapters' | 'scenes' | 'nodes'>, kind: TextHeadingKind): HeadingParameterHint[] {
  let scenes = combined.get(project.chapters);
  if (!scenes) combined.set(project.chapters, scenes = new WeakMap());
  let nodes = scenes.get(project.scenes);
  if (!nodes) scenes.set(project.scenes, nodes = new WeakMap());
  let kinds = nodes.get(project.nodes);
  if (!kinds) nodes.set(project.nodes, kinds = new Map());
  const cached = kinds.get(kind);
  if (cached) return cached;
  const collections = { 章节: project.chapters, 小章节: project.scenes, 段落: project.nodes };
  const order: TextHeadingKind[] = [kind, ...(['章节', '小章节', '段落'] as const).filter(other => other !== kind)];
  const fields = new Map<string, HeadingParameterValue[]>();
  for (const level of order) for (const field of collectionHints(collections[level])) {
    if (!fields.has(field.name)) fields.set(field.name, []);
    const values = fields.get(field.name)!;
    for (const value of field.values) if (values.length < 40 && !values.some(item => Object.is(item, value))) values.push(value);
  }
  const result = [...fields].map(([name, values]) => ({ name, values }));
  kinds.set(kind, result);
  return result;
}
