import { z } from 'zod';

const identifier = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const packageId = z.string().max(80).regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/);
const label = z.string().regex(/^[a-z][a-z0-9_]{0,159}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const scalar = z.union([z.string().max(32768), z.number().finite(), z.boolean()]);
const text = z.string().trim().min(1).max(120);
const reserved = new Set(['__proto__', 'constructor', 'prototype', '_return', 'renpy', 'store', 'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield']);
export const runtimeExtensionManifestFile = 'runtime-extension.vns.json';
export const runtimeExtensionStorageDirectory = 'vns-runtime-extensions';
export const runtimeExtensionCodeDirectory = 'vns-runtime-code';
export const runtimeExtensionPlatform = 'windows-renpy-8.5' as const;
export const runtimeExtensionPrefix = (id: string) => 'vnsx_' + id.replaceAll('.', '_').replaceAll('-', '_') + '_';

export function runtimeExtensionPathProblem(relative: string): string | undefined {
  if (!relative || relative.length > 220 || relative.split('/').length > 12 || !relative.split('/').every(part => part && part.length <= 100 && part !== '.' && part !== '..' && !/[<>:"\\|?*\x00-\x1f\x7f]/.test(part) && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) return '文件必须使用包内相对路径，不能使用链接或上级目录。';
  if (!/\.(rpy|py|dll|pyd|json|txt|csv|png|jpg|jpeg|webp|avif|ogg|opus|wav|mp3|flac|webm|mp4|ogv|ttf|otf|atlas|bin|dat)$/.test(relative)) return '高级代码包仅接受 Ren’Py、Python、Windows 库及配套数据文件，后缀需小写。';
}

export const runtimeExtensionPinSchema = z.strictObject({
  id: identifier.refine(value => !reserved.has(value)), name: text,
  type: z.enum(['number', 'string', 'boolean']), defaultValue: scalar,
}).superRefine((pin, context) => { if (typeof pin.defaultValue !== pin.type) context.addIssue({ code: 'custom', message: '入口参数的默认值与类型不一致。' }); });
export const runtimeExtensionEntrySchema = z.strictObject({
  id: identifier, name: text, label,
  inputs: z.array(runtimeExtensionPinSchema).max(32), outputs: z.array(runtimeExtensionPinSchema).max(16),
}).superRefine((entry, context) => {
  const pins = [...entry.inputs, ...entry.outputs];
  if (new Set(pins.map(pin => pin.id)).size !== pins.length) context.addIssue({ code: 'custom', message: '入口输入与输出参数标识不能重复。' });
});
export const runtimeExtensionManifestSchema = z.strictObject({
  format: z.literal('vns-runtime-extension'), formatVersion: z.literal(1), id: packageId,
  name: text, version: z.string().regex(/^(0|[1-9]\d{0,7})(\.(0|[1-9]\d{0,7})){2}$/),
  author: text, license: z.string().trim().min(1).max(2000), description: z.string().max(4000),
  platform: z.literal(runtimeExtensionPlatform),
  entries: z.array(runtimeExtensionEntrySchema).min(1).max(128),
  files: z.array(z.strictObject({ path: z.string().superRefine((value, context) => { const problem = runtimeExtensionPathProblem(value); if (problem) context.addIssue({ code: 'custom', message: problem }); }), sha256: hash })).min(1).max(4096),
}).superRefine((manifest, context) => {
  if (new Set(manifest.entries.map(entry => entry.id)).size !== manifest.entries.length || new Set(manifest.entries.map(entry => entry.label)).size !== manifest.entries.length) context.addIssue({ code: 'custom', message: '高级代码入口不能重复。' });
  if (new Set(manifest.files.map(file => file.path.toLowerCase())).size !== manifest.files.length) context.addIssue({ code: 'custom', message: '高级代码文件路径不能重复。' });
  if (!manifest.files.some(file => file.path.endsWith('.rpy'))) context.addIssue({ code: 'custom', message: '高级代码包至少需要一个 .rpy 入口文件。' });
  if (manifest.entries.some(entry => !entry.label.startsWith(runtimeExtensionPrefix(manifest.id)))) context.addIssue({ code: 'custom', message: `入口 Label 需要使用 ${runtimeExtensionPrefix(manifest.id)} 前缀，避免与其他包冲突。` });
});
export const nativeBlueprintSchema = z.strictObject({ packageId, entryId: identifier });
export type RuntimeExtensionManifest = z.infer<typeof runtimeExtensionManifestSchema>;
export type RuntimeExtensionEntry = z.infer<typeof runtimeExtensionEntrySchema>;
export interface RuntimeExtensionInfo { manifest: RuntimeExtensionManifest; fingerprint: string; trusted: boolean; directory: string; problem?: string }

export function canonicalRuntimeManifest(manifest: RuntimeExtensionManifest): string {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])])) : value;
  return JSON.stringify(canonical(runtimeExtensionManifestSchema.parse(manifest)));
}
