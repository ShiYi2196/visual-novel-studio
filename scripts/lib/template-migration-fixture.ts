import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionPageSlots } from '../../src/core/extension-state';
import { assetFiles, type Project } from '../../src/core/model';
import type { ProjectTemplate } from '../../src/core/project-templates';
import { readExtensionFolder } from '../../src/desktop/extension-library';
import { containedPath, parseProject } from '../../src/desktop/project-store';
import { retiredExtensionFixtureDirectory } from './retired-extension-fixtures';
import { readSavedProjectSource } from './saved-project-data';
import { templateFixtureDirectory } from './retired-template-fixtures';

export const migrationRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const neutralTemplateSlug = 'studio-neutral';
export const neutralTemplateId = `builtin:${neutralTemplateSlug}` as const satisfies ProjectTemplate;
export const neutralPackageId = 'studio.neutral';
export const migrationText = {
  first: '天色将晚，车站的灯一盏盏亮起。',
  second: '一封没有署名的信，放在长椅中央。',
  prompt: '你准备把信送到哪里？',
  leftChoice: '送往山上的邮局',
  rightChoice: '交给渡口的船夫',
  left: '邮局的窗前，有人一直等着这封信。',
  right: '船夫收好信，说下一班船就会出发。',
  final: '无论走哪条路，这段故事都属于新的作品。',
} as const;

export async function createMigrationRun(kind: 'desktop' | 'runtime') {
  if (process.env.VNS_INSTALLED_EXE) throw new Error('模板迁出验收只使用隔离的开发构建。');
  const parent = path.join(migrationRoot, 'artifacts/template-migration-2026-11-25', kind);
  await fs.mkdir(parent, { recursive: true });
  const output = await fs.mkdtemp(path.join(parent, 'run-'));
  const scratch = path.join(output, 'scratch');
  await fs.mkdir(scratch);
  return { root: migrationRoot, output, scratch };
}

export const migrationDigest = async (file: string) => createHash('sha256').update(await fs.readFile(file)).digest('hex');
export const readMigrationProject = async (file: string) => parseProject((await readSavedProjectSource(file)).value).project;

export async function migrationFiles(directory: string, prefix = ''): Promise<string[]> {
  const names: string[] = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink(), '验收内容不应包含外部链接：' + path.join(directory, entry.name));
    const relative = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) names.push(...await migrationFiles(path.join(directory, entry.name), relative));
    else if (entry.isFile()) names.push(relative);
  }
  return names.sort();
}

export async function emptyMigrationContent(scratch: string) {
  const content = containedPath(scratch, 'empty-content');
  await fs.mkdir(path.join(content, 'templates'), { recursive: true });
  await fs.mkdir(path.join(content, 'extensions'), { recursive: true });
  return content;
}

export async function neutralMigrationContent(scratch: string) {
  const content = containedPath(scratch, 'neutral-content');
  const templateSource = templateFixtureDirectory(migrationRoot, neutralTemplateSlug);
  const packageDirectory = retiredExtensionFixtureDirectory(migrationRoot, neutralPackageId);
  const hashes = new Map<string, string>();
  for (const source of [templateSource, packageDirectory]) {
    for (const file of await migrationFiles(source)) hashes.set(path.join(source, file), await migrationDigest(path.join(source, file)));
  }
  await Promise.all(['templates', 'extensions'].map(folder => fs.mkdir(path.join(content, folder), { recursive: true })));
  const files = await migrationFiles(templateSource);
  assert.ok(files.includes('project.vns.json'));
  assert.ok(files.every(file => !/aihong|哀鸿/i.test(file)), '兼容模板样本含有旧研究工程路径。');
  assert.deepEqual(await fs.readdir(path.join(content, 'templates')), []);
  assert.deepEqual(await fs.readdir(path.join(content, 'extensions')), []);
  const template = parseProject(JSON.parse(await fs.readFile(path.join(templateSource, 'project.vns.json'), 'utf8'))).project;
  assertNeutralProject(template);
  for (const slot of extensionPageSlots) assert.equal(template.ui.pages?.[slot]?.layout, ['main', 'say', 'choice'].includes(slot) ? 'custom' : 'native');
  const source = await readExtensionFolder(packageDirectory);
  assert.equal(source.manifest.id, neutralPackageId);
  assert.deepEqual(source.manifest.bindings, [], '中性默认包应可直接添加到没有参数的空白作品。');
  assert.deepEqual(source.manifest.provides.map(resource => resource.kind === 'page' ? resource.slot : resource.kind).sort(), ['choice', 'main', 'say']);
  assertNeutralProject(source.project);
  assert.doesNotMatch(JSON.stringify(source.manifest), /aihong|哀鸿|\bSLY\b/i);
  return { content, template, source, files, hashes, packageDirectory };
}

export async function assertMigrationSourcesUnchanged(hashes: ReadonlyMap<string, string>) {
  for (const [file, digest] of hashes) assert.equal(await migrationDigest(file), digest, '验收修改了来源内容：' + file);
}

export function assertNeutralProject(project: Project) {
  assert.doesNotMatch(JSON.stringify(project), /aihong|哀鸿|\bSLY\b/i);
  for (const asset of project.assets) {
    assert.equal(asset.externalPath, undefined, '中性内容不能依赖外部素材路径。');
    assert.deepEqual(asset.externalFiles ?? {}, {}, '中性内容不能依赖外部素材文件。');
    for (const file of assetFiles(asset)) assert.ok(!path.isAbsolute(file) && !file.replaceAll('\\', '/').split('/').includes('..'));
  }
}

export function migrationStory(input: Project): Project {
  const project = structuredClone(input);
  const chapterId = 'qa_migration_chapter', sceneId = 'qa_migration_scene';
  project.chapters = [{ id: chapterId, name: '车站来信' }];
  project.scenes = [{ id: sceneId, chapterId, name: '两条送信路线' }];
  project.entryId = 'qa_start';
  project.scriptText = undefined;
  project.playerDefaults = { ...project.playerDefaults, fullscreen: false, windowSize: '1280x720', dialogueOpacity: 1 };
  project.variables.push(
    { id: 'qa_migration_mark', name: '本轮路线', type: 'number', initial: 0, persistent: false },
    { id: 'qa_migration_seen', name: '跨周目验收记录', type: 'number', initial: 0, persistent: true },
  );
  const base = (id: string, name: string, column: number) => ({ id, name, sceneId, x: 80 + column * 220, y: 100 });
  project.nodes = [
    { ...base('qa_start', '开始', 0), kind: 'start', next: 'qa_mark_first' },
    { ...base('qa_mark_first', '记录开场', 1), kind: 'set', variableId: 'qa_migration_mark', operation: 'set', value: 1, next: 'qa_first' },
    { ...base('qa_first', '车站的灯', 2), kind: 'passage', next: 'qa_mark_second', lines: [{ id: 'qa_line_first', text: migrationText.first, actions: [] }] },
    { ...base('qa_mark_second', '记录来信', 3), kind: 'set', variableId: 'qa_migration_mark', operation: 'set', value: 2, next: 'qa_second' },
    { ...base('qa_second', '没有署名的信', 4), kind: 'passage', next: 'qa_choice', lines: [{ id: 'qa_line_second', text: migrationText.second, actions: [] }] },
    { ...base('qa_choice', '选择路线', 5), kind: 'choice', prompt: migrationText.prompt, choices: [
      { id: 'qa_option_left', text: migrationText.leftChoice, target: 'qa_mark_left' },
      { id: 'qa_option_right', text: migrationText.rightChoice, target: 'qa_mark_right' },
    ] },
    { ...base('qa_mark_left', '记录邮局路线', 6), kind: 'set', variableId: 'qa_migration_mark', operation: 'set', value: 11, next: 'qa_left' },
    { ...base('qa_left', '山上邮局', 7), kind: 'passage', next: 'qa_final', lines: [{ id: 'qa_line_left', text: migrationText.left, actions: [] }] },
    { ...base('qa_mark_right', '记录渡口路线', 6), y: 320, kind: 'set', variableId: 'qa_migration_mark', operation: 'set', value: 22, next: 'qa_right' },
    { ...base('qa_right', '渡口船夫', 7), y: 320, kind: 'passage', next: 'qa_final', lines: [{ id: 'qa_line_right', text: migrationText.right, actions: [] }] },
    { ...base('qa_final', '自己的故事', 8), kind: 'passage', next: 'qa_end', lines: [{ id: 'qa_line_final', text: migrationText.final, actions: [] }] },
    { ...base('qa_end', '结束', 9), kind: 'end' },
  ];
  return project;
}

export function migrationWorkData(project: Project) {
  return { id: project.id, name: project.name, version: project.version, entryId: project.entryId, nodes: project.nodes, chapters: project.chapters,
    scenes: project.scenes, characters: project.characters, variables: project.variables.filter(variable => variable.id.startsWith('qa_migration_')) };
}
