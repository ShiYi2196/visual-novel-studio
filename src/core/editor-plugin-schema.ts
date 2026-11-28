import { z } from 'zod';
import { gamePresetSchema } from './game-preset-schema';

export const editorPluginManifestFile = 'editor-plugin.vns.json';
export const editorPluginStorageDirectory = 'editor';
export const editorPluginLimits = { fields: 32, commands: 64, files: 256, changes: 2000, passages: 1000, lines: 10000, outputCharacters: 2_000_000, inputCharacters: 1_000_000 } as const;

const reserved = new Set(['__proto__', 'constructor', 'prototype']);
const identifier = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).refine(value => !reserved.has(value), '标识不能使用保留名称。');
const resourceId = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const packageId = z.string().max(80).regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/).refine(value => !reserved.has(value), '插件标识不能使用保留名称。');
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const name = z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]+$/, '名称不能包含换行或控制字符。');
const words = z.string().max(32768);
const scalar = z.union([z.string().max(editorPluginLimits.inputCharacters), z.number().finite(), z.boolean()]);

export function editorPluginPathProblem(relative: string): string | undefined {
  const parts = relative.split('/');
  if (!relative || relative.length > 220 || parts.length > 12 || !parts.every(part => part && part.length <= 100 && part !== '.' && part !== '..' && !/[<>:"\\|?*\x00-\x1f\x7f]/.test(part) && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) return '插件文件必须使用包内相对路径，不能使用上级目录、盘符或特殊文件名。';
  if (!/\.(cjs|js|json|txt|md|csv)$/.test(relative)) return '编辑器插件仅接受小写后缀的 JavaScript 与配套文本数据文件。';
  if (relative.toLowerCase() === editorPluginManifestFile) return '文件清单不能包含插件清单自身。';
}

const fieldBase = { id: identifier, label: name, required: z.boolean().optional() };
const editorPluginFieldSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...fieldBase, type: z.literal('text'), defaultValue: words.optional() }),
  z.strictObject({ ...fieldBase, type: z.literal('multiline'), defaultValue: z.string().max(editorPluginLimits.inputCharacters).optional() }),
  z.strictObject({ ...fieldBase, type: z.literal('number'), defaultValue: z.number().finite().optional() }),
  z.strictObject({ ...fieldBase, type: z.literal('boolean'), defaultValue: z.boolean().optional() }),
  z.strictObject({ ...fieldBase, type: z.literal('asset'), assetKind: z.enum(['image', 'audio', 'video', 'font']).optional(), defaultValue: z.union([resourceId, z.literal('')]).optional() }),
  z.strictObject({ ...fieldBase, type: z.literal('character'), defaultValue: z.union([resourceId, z.literal('')]).optional() }),
  z.strictObject({ ...fieldBase, type: z.literal('color'), defaultValue: z.union([z.string().regex(/^#[0-9a-fA-F]{6}$/, '颜色必须使用六位十六进制色值。'), z.literal('')]).optional() }),
  z.strictObject({ ...fieldBase, type: z.literal('select'), defaultValue: words.optional(), options: z.array(z.strictObject({ label: name, value: words })).min(1).max(256) }),
]).superRefine((field, context) => {
  if (field.type !== 'select') return;
  if (new Set(field.options.map(option => option.value)).size !== field.options.length) context.addIssue({ code: 'custom', path: ['options'], message: '下拉选项的值不能重复。' });
  if (field.defaultValue !== undefined && !field.options.some(option => option.value === field.defaultValue)) context.addIssue({ code: 'custom', path: ['defaultValue'], message: '默认值必须是下拉选项中的一个。' });
});

const editorPluginCommandSchema = z.strictObject({
  id: identifier, name, description: z.string().max(4000), fields: z.array(editorPluginFieldSchema).max(editorPluginLimits.fields),
}).superRefine((command, context) => {
  if (new Set(command.fields.map(field => field.id)).size !== command.fields.length) context.addIssue({ code: 'custom', path: ['fields'], message: '命令的输入字段标识不能重复。' });
});

export const editorPluginManifestSchema = z.strictObject({
  formatVersion: z.literal(1), apiVersion: z.literal(1), id: packageId, name,
  version: z.string().regex(/^(0|[1-9]\d{0,7})(\.(0|[1-9]\d{0,7})){2}$/),
  author: name, description: z.string().max(4000), entry: z.literal('main.cjs'),
  permissions: z.array(z.enum(['project.read', 'project.propose'])).min(1).max(2),
  commands: z.array(editorPluginCommandSchema).min(1).max(editorPluginLimits.commands),
  files: z.array(z.strictObject({
    path: z.string().superRefine((value, context) => { const problem = editorPluginPathProblem(value); if (problem) context.addIssue({ code: 'custom', message: problem }); }),
    sha256: fingerprint,
  })).min(1).max(editorPluginLimits.files),
}).superRefine((manifest, context) => {
  if (new Set(manifest.permissions).size !== manifest.permissions.length) context.addIssue({ code: 'custom', path: ['permissions'], message: '插件权限不能重复。' });
  if (!manifest.permissions.includes('project.read')) context.addIssue({ code: 'custom', path: ['permissions'], message: '编辑器命令需要声明读取作品快照的权限。' });
  if (new Set(manifest.commands.map(command => command.id)).size !== manifest.commands.length) context.addIssue({ code: 'custom', path: ['commands'], message: '插件命令标识不能重复。' });
  const paths = new Set(manifest.files.map(file => file.path.toLowerCase()));
  if (paths.size !== manifest.files.length) context.addIssue({ code: 'custom', path: ['files'], message: '插件文件路径不能重复，大小写不同也视为重复。' });
  if (!manifest.files.some(file => file.path === manifest.entry)) context.addIssue({ code: 'custom', path: ['files'], message: '文件清单缺少 main.cjs 入口。' });
  if (manifest.files.some(file => file.path.split('/').slice(0, -1).some((_, index, parts) => paths.has(parts.slice(0, index + 1).join('/').toLowerCase())))) context.addIssue({ code: 'custom', path: ['files'], message: '插件文件路径不能同时用作文件和目录。' });
});

export type EditorPluginManifest = z.infer<typeof editorPluginManifestSchema>;
export type EditorPluginField = z.infer<typeof editorPluginFieldSchema>;
export type EditorPluginCommand = z.infer<typeof editorPluginCommandSchema>;
export const editorPluginInfoSchema = z.strictObject({ manifest: editorPluginManifestSchema, fingerprint, directory: z.string().min(1).max(32768), enabled: z.boolean(), problem: z.string().max(4000).optional() });
export type EditorPluginInfo = z.infer<typeof editorPluginInfoSchema>;

export const editorPluginValuesSchema = z.preprocess((value, context) => {
  if (value && typeof value === 'object' && Object.keys(value).some(key => reserved.has(key))) context.addIssue({ code: 'custom', message: '插件输入不能包含保留名称。' });
  return value;
}, z.record(identifier, scalar).superRefine((values, context) => {
  if (Object.keys(values).length > editorPluginLimits.fields || JSON.stringify(values).length > editorPluginLimits.inputCharacters) context.addIssue({ code: 'custom', message: '插件输入过多，请分批处理。' });
}));
export type EditorPluginValues = z.infer<typeof editorPluginValuesSchema>;

export function editorPluginCommandValues(manifest: EditorPluginManifest, commandId: string, rawValues: unknown): EditorPluginValues {
  const command = editorPluginManifestSchema.parse(manifest).commands.find(item => item.id === commandId);
  if (!command) throw new Error('插件命令不存在，请刷新插件列表。');
  const values = editorPluginValuesSchema.parse(rawValues);
  const fieldIds = new Set(command.fields.map(field => field.id));
  const extra = Object.keys(values).find(key => !fieldIds.has(key));
  if (extra) throw new Error(`插件命令不接受输入字段：${extra}`);
  const result: EditorPluginValues = {};
  for (const field of command.fields) {
    const value = Object.hasOwn(values, field.id) ? values[field.id] : field.defaultValue;
    if (value === undefined) {
      if (field.required) throw new Error(`请填写「${field.label}」。`);
      continue;
    }
    const expected = field.type === 'number' ? 'number' : field.type === 'boolean' ? 'boolean' : 'string';
    if (typeof value !== expected) throw new Error(`「${field.label}」的输入类型不正确。`);
    if (field.required && typeof value === 'string' && !value.trim()) throw new Error(`请填写「${field.label}」。`);
    if (typeof value === 'string' && field.type !== 'multiline' && value.length > 32768) throw new Error(`「${field.label}」的输入过长。`);
    if (field.type === 'select' && !field.options.some(option => option.value === value)) throw new Error(`请为「${field.label}」选择列表中的值。`);
    if (field.type === 'color' && value !== '' && !/^#[0-9a-fA-F]{6}$/.test(String(value))) throw new Error(`「${field.label}」必须填写六位十六进制色值，例如 #71C0AB。`);
    if ((field.type === 'asset' || field.type === 'character') && value !== '' && !resourceId.safeParse(value).success) throw new Error(`请为「${field.label}」选择有效的${field.type === 'asset' ? '素材' : '角色'}。`);
    result[field.id] = value;
  }
  return editorPluginValuesSchema.parse(result);
}

const editorPluginChangeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('saveGamePreset'), preset: gamePresetSchema }),
  z.strictObject({ kind: z.literal('renameResource'), resource: z.enum(['asset', 'character', 'chapter', 'scene', 'node']), id: resourceId, name }),
  z.strictObject({ kind: z.literal('setLineText'), nodeId: resourceId, lineId: resourceId, text: words }),
  z.strictObject({ kind: z.literal('appendChapter'), name, passages: z.array(z.strictObject({
    name, lines: z.array(z.strictObject({ speakerId: resourceId.optional(), text: words })).min(1).max(editorPluginLimits.lines),
  })).min(1).max(editorPluginLimits.passages) }),
]);

export const editorPluginResultSchema = z.strictObject({
  summary: z.string().trim().min(1).max(4000), messages: z.array(z.string().max(4000)).max(100).default([]),
  changes: z.array(editorPluginChangeSchema).max(editorPluginLimits.changes).default([]),
}).superRefine((result, context) => {
  let passages = 0, lines = 0;
  for (const change of result.changes) if (change.kind === 'appendChapter') {
    passages += change.passages.length;
    for (const passage of change.passages) lines += passage.lines.length;
  }
  if (passages > editorPluginLimits.passages || lines > editorPluginLimits.lines) context.addIssue({ code: 'custom', path: ['changes'], message: '一次命令新增的段落或台词过多，请分批导入。' });
  if (JSON.stringify(result).length > editorPluginLimits.outputCharacters) context.addIssue({ code: 'custom', message: '插件返回内容过大，请分批处理。' });
});
export type EditorPluginResult = z.infer<typeof editorPluginResultSchema>;

export const editorPluginPreviewSchema = z.strictObject({
  token: z.string().min(1).max(128), pluginId: packageId, pluginName: name, commandId: identifier, fingerprint,
  result: editorPluginResultSchema, impacts: z.array(z.string().max(1000)).max(editorPluginLimits.changes + 2), changed: z.boolean(),
});
export type EditorPluginPreview = z.infer<typeof editorPluginPreviewSchema>;

export function canonicalEditorPluginManifest(manifest: EditorPluginManifest): string {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])])) : value;
  return JSON.stringify(canonical(editorPluginManifestSchema.parse(manifest)));
}
