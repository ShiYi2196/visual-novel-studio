import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { createProject, projectSchema, type Project, type UiComponent } from '../../src/core/model';
import { silentUiSounds } from '../../src/core/ui-button-behavior-state';

export const objectWorkflowQa = {
  id: 'qa_ui_owned_component_workflow', title: '对象组合操作验收', line: 'qa_composed_first_line', story: '从带图标的对象进入了故事。',
  passive: '港口告示牌', active: '启航入口', volume: '配乐设置', passiveText: '这里不能点击', activeText: '开始航行',
  oldImage: 'old_harbor_badge', settings: 'old_settings_button', back: 'old_settings_back', oldSimple: 'old_detachable_harbor_button',
  idle: { id: 'asset_workflow_teal', name: '海绿色标记', file: 'workflow-teal.png', rgb: [31, 197, 154] },
  activeMark: { id: 'asset_workflow_amber', name: '橙金色标记', file: 'workflow-amber.png', rgb: [235, 139, 36] },
} as const;

export async function createObjectWorkflowRun(suite: 'editor' | 'runtime' | 'native-actions') {
  assert.ok(!process.env.VNS_INSTALLED_EXE, '仅验收本轮开发版。');
  const root = await fs.realpath(fileURLToPath(new URL('../..', import.meta.url)));
  assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录执行。');
  let parent = root;
  for (const part of ['artifacts', 'ui-object-workflow-2026-11-27', suite]) {
    parent = path.join(parent, part);
    await fs.mkdir(parent).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    const stat = await fs.lstat(parent);
    assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
    assert.equal(path.relative(parent, await fs.realpath(parent)), '', '本轮证据路径不能经过重解析点。');
  }
  const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch');
  await fs.mkdir(scratch);
  return { root, output, scratch, evidenceRoot: path.dirname(parent) };
}

export async function writeObjectWorkflowAssets(source: string) {
  const directory = path.join(source, 'assets'); await fs.mkdir(directory, { recursive: true });
  for (const asset of [objectWorkflowQa.idle, objectWorkflowQa.activeMark]) {
    const image = new PNG({ width: 64, height: 64 }); image.data.fill(Buffer.from([...asset.rgb, 255]));
    await fs.writeFile(path.join(directory, asset.file), PNG.sync.write(image));
  }
}

export function makeObjectWorkflowFixture() {
  const qa = objectWorkflowQa, project = createProject(qa.title);
  project.id = qa.id; project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.playerDefaults = { fullscreen: false, textSpeed: 0, windowSize: '1280x720' };
  project.ui.pages = { main: { layout: 'custom' }, preferences: { layout: 'custom' }, say: { showQuickMenu: false } };
  project.assets = [qa.idle, qa.activeMark].map(asset => ({ id: asset.id, name: asset.name, kind: 'image', category: 'ui', path: 'assets/' + asset.file, width: 64, height: 64 }));
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage);
  passage.lines = [{ id: qa.line, text: qa.story, actions: [] }];
  project.ui.components = [
    { id: qa.oldImage, page: 'main', kind: 'image', text: '', name: '原版徽标', assetId: qa.idle.id, x: .07, y: .075, width: .05, height: .075 },
    { id: qa.settings, page: 'main', kind: 'button', name: '原版系统入口', text: '调整音量', x: .1, y: .77, width: .23, height: .09, action: 'preferences', ...silentUiSounds },
    { id: qa.back, page: 'preferences', kind: 'button', name: '原版返回', text: '回到港口', x: .73, y: .78, width: .2, height: .1, action: 'return', ...silentUiSounds },
    { id: qa.oldSimple, page: 'main', kind: 'button', name: '港务手册入口', text: '查看航行设置', x: .54, y: .74, width: .21, height: .08, action: 'preferences' },
  ];
  return projectSchema.parse(project);
}

export function workflowComponent(project: Project, id: string) {
  const found = project.ui.components.find(item => item.id === id); assert.ok(found, `缺少 ${id}`); return found;
}

export function workflowTree(project: Project, root: UiComponent) {
  const descendants = new Set([root.id]), result = [root];
  for (let index = 0; index < result.length; index++) {
    for (const component of project.ui.components) if (!descendants.has(component.id) && (component.objectId ?? component.parentId) === result[index].id) {
      descendants.add(component.id); result.push(component);
    }
  }
  return result;
}

export function workflowMember(project: Project, root: UiComponent, kind: UiComponent['kind']) {
  const matches = workflowTree(project, root).filter(item => !item.objectRoot && item.kind === kind);
  assert.equal(matches.length, 1, `${root.name} 应有一个 ${kind}`); assert.ok(matches[0].objectId); return matches[0];
}

export function workflowNamedRoot(project: Project, name: string) {
  const roots = project.ui.components.filter(item => item.objectRoot && !item.parentId && item.name === name);
  assert.equal(roots.length, 1, `应有一个名为「${name}」的对象`); return roots[0];
}
