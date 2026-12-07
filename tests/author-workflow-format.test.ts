import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createProject, projectSchema, type Project, type StageAction } from '../src/core/model';
import { defaultShowCharacter } from '../src/core/character-presets';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { authorWorkflowProjectFormat, pageAndBindingFormat, withAuthorWorkflowFormat, withStoredTextFormat } from '../src/core/project-format';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { applyTextScript } from '../src/core/text-script';
import { currentScriptText } from '../src/core/script-text';
import { autosaveProject, loadProject, saveProject } from '../src/desktop/project-store';

const music = (track?: number): StageAction => ({ kind: 'stopMusic', fade: .3, ...(track !== undefined ? { track } : {}) });
const withAction = (action: StageAction) => {
  const project = createProject();
  const node = project.nodes.find(node => node.kind === 'passage');
  assert.ok(node?.kind === 'passage');
  node.lines = [{ id: 'a_line', text: '雨停了。', actions: [action] }];
  return project;
};

test('仅旧音乐、空对象和普通台词的工程保留原格式和快照身份', () => {
  for (const project of [createProject(), withAction(music()), withAction(music(1)), withAction(defaultShowCharacter())]) {
    assert.ok(pageAndBindingFormat(project) < authorWorkflowProjectFormat);
    assert.equal(withAuthorWorkflowFormat(project), project);
    assert.ok(projectSchema.safeParse(project).success);
  }
});

test('玩法、按轨控制、角色的显式无动画分别要求新格式；恢复草稿遵循同一约定', () => {
  const preset = createProject();
  preset.gamePresets = [{ id: 'one_scene', name: '调查', pageId: 'clue_page' }];
  for (const project of [preset, withAction(music(2)), withAction({ kind: 'musicVolume', volume: .5, fade: 1 }), withAction(defaultShowCharacter({ actorExitMotion: false }))]) {
    assert.equal(pageAndBindingFormat(project), 19);
    assert.equal(projectSchema.safeParse(project).success, false);
    assert.equal(projectDraftSchema.safeParse(project).success, false);
    const upgraded = withAuthorWorkflowFormat(project);
    assert.equal(upgraded.schemaVersion, 19);
    assert.equal(upgraded.nodes, project.nodes);
    assert.equal(projectDraftSchema.parse(upgraded).schemaVersion, 19);
    assert.equal(projectSchema.parse(upgraded).schemaVersion, 19);
  }
});

test('保存和恢复使用的原文格式识别不改写草稿，不把台词、注释或默认轨误判为新功能', () => {
  const raw = (content: string) => ({ schemaVersion: 1 as const, scriptText: { content } });
  for (const content of ['旁白：示例 @玩法预设：现场。\n; @停止音乐：0，轨道=2', '@背景音乐：晨曲，轨道=1', '@显示角色：立绘']) {
    const draft = raw(content);
    assert.equal(withStoredTextFormat(draft), draft);
  }
  for (const content of ['\uFEFF  ／玩法预设：调查\r\n; 原注释保留', '/stopMusic：0，track=2', '@动作：@音乐音量：0.6', '@show：入场动画=无']) {
    const draft = raw(content), stored = withStoredTextFormat(draft);
    assert.equal(stored.schemaVersion, 19);
    assert.equal(stored.scriptText, draft.scriptText);
    assert.equal(draft.schemaVersion, 1);
  }
});

test('文本编辑未应用的第二轨命令：自动恢复与正式重开均保留原文和格式', async context => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-author-workflow-'));
  context.after(() => fs.rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'project.vns.json'), base = createProject();
  await saveProject(file, base);
  await fs.utimes(file, new Date(0), new Date(0));
  const content = '# 章节：夜雨\n# 段落：街口\n/停止音乐：0.5，轨道=2\n; 手写注释\n旁白：天晴了。';
  const draft = { ...base, scriptText: currentScriptText(content, '夜雨') };
  await autosaveProject(file, draft);
  const recovered = await loadProject(file);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.project.schemaVersion, 19);
  assert.equal(recovered.project.scriptText?.content, content);
  assert.equal((await saveProject(file, draft)).project.schemaVersion, 19);
  const saved = await loadProject(file);
  assert.equal(saved.project.scriptText?.content, content);
  assert.equal(saved.project.schemaVersion, 19);
  assert.equal(saved.recovered, false);
});

test('未应用的旋转原文在写盘校验前升级，保存和恢复均不修改结构化剧情', async context => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-rotation-save-'));
  context.after(() => fs.rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'project.vns.json'), base = createProject();
  await saveProject(file, base);
  await fs.utimes(file, new Date(0), new Date(0));
  const content = '# 章节：旋转\n# 段落：街口\n@显示角色：变换={"横向位置":0.75,"旋转":12}\n旁白：未应用正文。';
  const draft = { ...base, scriptText: currentScriptText(content) };
  assert.equal(projectSchema.safeParse(draft).success, false);
  await autosaveProject(file, draft);
  const recovered = await loadProject(file);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.project.schemaVersion, 31);
  assert.equal(recovered.project.scriptText?.content, content);
  assert.deepEqual(recovered.project.nodes, base.nodes);
  const saved = await saveProject(file, draft);
  assert.equal(saved.project.schemaVersion, 31);
  const reopened = await loadProject(file);
  assert.equal(reopened.project.scriptText?.content, content);
  assert.deepEqual(reopened.project.nodes, base.nodes);
  assert.equal(draft.schemaVersion, base.schemaVersion);
  const invalid = { ...draft, scriptText: { ...draft.scriptText, content: 12 } };
  await assert.rejects(autosaveProject(file, invalid as unknown as Project));
  assert.equal((await loadProject(file)).project.scriptText?.content, content);
});

test('蓝图封装、效果指令和导入剧本文本不会把第二轨存成旧格式', () => {
  const project = createProject(), graph = createBlueprintGraph('function', '环境开关');
  const node = blueprintNodeDefaults('savedAction');
  node.properties.action = JSON.stringify(music(2)); graph.nodes.push(node);
  assert.equal(pageAndBindingFormat({ ...project, blueprints: [graph] }), 19);
  assert.equal(pageAndBindingFormat({ ...project, effects: [{ id: 'fade', name: '雨渐停', commands: ['@停止音乐：淡出秒数=1，轨道=2'] }] }), 19);
  const parsed = applyTextScript(project, '# 章节：第一章\n# 小章节：雨中\n# 段落：一\n@停止音乐：淡出秒数=1，轨道=2\n旁白：雨停了。');
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  assert.equal(parsed.project.schemaVersion, 19);
  assert.equal(project.schemaVersion, 1);
});
