import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnosticLocation, diagnosticSourceLine } from '../src/core/diagnostic-location';
import { addGameFlowStep } from '../src/core/game-flow-graph';
import { createProject } from '../src/core/model';
import { currentScriptText } from '../src/core/script-text';
import { applyTextScript } from '../src/core/text-script';
import { insertUiObject } from '../src/core/ui-objects';
import { checkGodotCompatibility } from '../src/renderer/godot-compatibility';

test('手动检查只返回诊断，并按游戏启动入口检查标题前流程', () => {
  const project = createProject();
  assert.deepEqual(checkGodotCompatibility(project), { kind: 'completed', issues: [] });
  const step = addGameFlowStep(project, 'beforeTitle', { kind: 'blueprint', graphId: 'missing_intro' });
  const before = structuredClone(project);
  const result = checkGodotCompatibility(project);
  assert.equal(result.kind, 'completed');
  const issue = result.issues.find(item => item.code === 'preview.godot.startup');
  assert.ok(issue && issue.severity === 'error');
  assert.deepEqual(diagnosticLocation(project, issue).destination, {
    kind: 'gameFlow', target: { phase: 'beforeTitle', stepId: step.id },
  });
  assert.deepEqual(project, before);
});

test('未应用的文本参与编译，保留解析警告及真实素材错误的对白位置', () => {
  const project = createProject();
  project.assets.push({ id: 'rain', name: '夜雨', kind: 'audio', path: 'assets/rain.flac', category: 'sound' });
  const source = ['# 段落：窗前【window】', '@对白标记：listen', '@音效：夜雨', '旁白：听见了〖雨声｜飞走〗。', '@返回标题界面'].join('\n');
  project.scriptText = currentScriptText(source);
  const before = structuredClone(project);
  const result = checkGodotCompatibility(project);
  assert.equal(result.kind, 'completed');
  assert.ok(result.issues.some(issue => issue.severity === 'warning' && issue.sourceLine === 4 && issue.message.includes('飞走')));
  const error = result.issues.find(issue => issue.severity === 'error' && issue.code === 'preview.godot.story');
  assert.ok(error);
  assert.equal(error.assetId, 'rain');
  assert.equal(error.nodeId, 'window');
  assert.equal(error.lineId, 'listen');
  assert.equal(diagnosticSourceLine(error, applyTextScript(project, source)), 4);
  assert.deepEqual(project, before);
});

test('文本错误先定位原行，阻止使用旧剧情或部分解析结果继续编译', () => {
  const project = createProject();
  addGameFlowStep(project, 'beforeTitle', { kind: 'blueprint', graphId: 'missing_intro' });
  project.scriptText = currentScriptText('# 段落：窗前\n@未知指令：夜雨\n旁白：雨停了。');
  const result = checkGodotCompatibility(project);
  assert.equal(result.kind, 'invalidText');
  assert.ok(result.issues.some(issue => issue.severity === 'error' && issue.sourceLine === 2));
  assert.ok(result.issues.every(issue => !issue.code?.startsWith('preview.godot.')));
});

test('编译警告定位到当前启用方案里的对白组件', () => {
  const project = createProject();
  project.ui.instances = [{ id: 'night', name: '夜间', components: [], pages: { say: { layout: 'custom' } } }];
  project.ui.activeInstanceId = 'night';
  const owner = insertUiObject(project, 'ui:say', 'text', { binding: 'dialogue', visible: false });
  const member = project.ui.instances[0].components.find(component => component.objectId === owner.id);
  assert.ok(member);
  const result = checkGodotCompatibility(project);
  assert.equal(result.kind, 'completed');
  const issue = result.issues.find(item => item.code === 'preview.godot.dialogue');
  assert.ok(issue && issue.severity === 'warning');
  assert.deepEqual(diagnosticLocation(project, issue).destination, {
    kind: 'ui', target: { page: 'say', instanceId: 'night', componentId: member.id },
  });
});

test('检查内部异常明确报告失败', () => {
  const project = createProject();
  Object.defineProperty(project, 'assets', { get() { throw new Error('读取素材列表失败'); } });
  assert.deepEqual(checkGodotCompatibility(project), { kind: 'failed', error: '读取素材列表失败' });
});
