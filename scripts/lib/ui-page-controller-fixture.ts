import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import { connectPageToButton, createCustomUiPage } from '../../src/core/game-flow';
import { createProject, projectSchema, type Project, type UiComponent } from '../../src/core/model';
import { requireProjectFormat } from '../../src/core/project-format';
import { setUiBehaviorDefinition } from '../../src/core/ui-behavior-definition';
import type { UiControllerRoute } from '../../src/core/ui-controller-schema';

export const controllerQa = {
  title: '渡口的页面控制器',
  actorId: 'qa_controller_actor',
  actor: '渡口守夜人',
  firstId: 'qa_controller_spoken',
  first: '渡口今夜不关门。',
  secondId: 'qa_controller_narrated',
  second: '河面上的雾渐渐散开。',
  initialVolume: .72,
  parameter: { id: 'qa_controller_sign', name: '渡口暗号', initial: '', entered: 'RIVER' },
  customName: '渡口登记页',
  ids: {
    title: 'qa_controller_title', start: 'qa_controller_start', spare: 'qa_controller_backup_start', preferences: 'qa_controller_preferences',
    say: 'qa_controller_say', body: 'qa_controller_body', alternate: 'qa_controller_alt_body', alternateObject: 'qa_controller_alt_object', speaker: 'qa_controller_speaker', stage: 'qa_controller_stage',
    openCustom: 'qa_controller_open_custom', openSave: 'qa_controller_open_save', openSettings: 'qa_controller_open_settings',
    settings: 'qa_controller_settings', slider: 'qa_controller_slider', sliderObject: 'qa_controller_slider_object', inputObject: 'qa_controller_input_object', settingsBack: 'qa_controller_settings_back',
    saves: 'qa_controller_saves', slots: 'qa_controller_slots', savesBack: 'qa_controller_saves_back',
    historyBack: 'qa_controller_legacy_history_back',
    custom: 'qa_controller_custom', customInput: 'qa_controller_input', customText: 'qa_controller_readout',
  },
} as const;

export const uiControllerReuseEvidence = 'ui-controller-reuse-2026-11-26';
export const uiTextInspectorEvidence = 'ui-text-inspector-2026-11-26';

export const textInspectorQa = {
  speakerTarget: 'qa_text_inspector_speaker',
  opacity: { id: 'qa_text_inspector_opacity', name: '正文不透明度', initial: .85 },
  port: { id: 'qa_text_inspector_heading', target: 'qa_text_inspector_heading_text', name: '本次登记标题', initial: '渡口登记 · 默认标题', changed: '渡口登记 · 本次输入' },
  standalone: '渡口告示 · 固定正文',
  attached: '备用正文 · 固定文字',
  prefix: '暗号：',
} as const;

export const textReceiverQa = {
  graph: 'qa_text_receiver_write', behavior: 'qa_text_receiver_click', graphName: '验收 · 写入指定文字',
  object: 'qa_text_receiver_object', other: 'qa_text_receiver_other', target: 'qa_text_receiver_target', button: 'qa_text_receiver_button',
  name: '同名接收文字', otherText: '左侧原文字', targetText: '右侧原文字', written: '只更新右侧文字',
  source: 'function write_label(target: component, value: string): void {\n  setText(target, value);\n}',
} as const;

export function addUiTextReceiverFixture(project: Project, wire = false) {
  const { graph, behavior, graphName, object, other, target, button, name, otherText, targetText, written, source } = textReceiverQa;
  project.blueprints.push({ id: graph, name: graphName, kind: 'function', nodes: [], links: [],
    script: { language: 'vns-ts', version: 1, source }, ...behaviorScriptPins(compileBehaviorScript(source)) });
  if (!wire) setUiBehaviorDefinition(project, graph, true);
  const text = (id: string, value: string, align: 'left' | 'right'): UiComponent => ({ id, name, kind: 'text', page: 'main', objectId: object,
    text: value, x: 0, y: 0, width: 1, height: 1, style: { align, fontSize: 30 } });
  project.ui.components.push(
    { id: object, kind: 'panel', page: 'main', name: '脚本文字空对象', objectRoot: true, text: '', x: .18, y: .16, width: .64, height: .10 },
    text(other, otherText, 'left'), text(target, targetText, 'right'),
    { id: button, kind: 'button', page: 'main', name: '脚本写文字按钮', text: '执行文字脚本', x: .34, y: .56, width: .32, height: .10,
      ...(wire ? { scriptBehaviors: [{ id: behavior, graphId: graph, event: 'click', inputs: { target: { source: 'component', componentId: target }, value: { source: 'constant', value: written } } }] } : {}) },
  );
  requireProjectFormat(project, 13);
}

export async function createUiPageControllerRunDirectory(suite: 'editor' | 'runtime' | 'native-hosts' | 'lists-editor' | 'lists-runtime', evidenceRoot = process.env.VNS_UI_CONTROLLER_EVIDENCE_ROOT ?? 'ui-page-controllers-2026-11-26') {
  if (process.env.VNS_INSTALLED_EXE) throw new Error('请使用本轮源码开发版验收，不使用安装版。');
  assert.match(evidenceRoot, /^ui-(?:page-controllers|controller-reuse|text-inspector)-2026-11-26$/, '请明确指定允许的页面控制器证据根目录名。');
  const root = await fs.realpath(fileURLToPath(new URL('../..', import.meta.url)));
  assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录运行验收。');
  let parent = root;
  for (const part of ['artifacts', evidenceRoot, suite]) {
    parent = path.join(parent, part);
    await fs.mkdir(parent).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    const info = await fs.lstat(parent);
    assert.ok(info.isDirectory() && !info.isSymbolicLink(), parent);
    assert.equal(path.relative(parent, await fs.realpath(parent)), '', '证据目录不得经过重解析点。');
  }
  const output = await fs.mkdtemp(path.join(parent, 'run-'));
  const scratch = path.join(output, 'scratch');
  await fs.mkdir(scratch);
  return { root, output, scratch, evidenceRoot: path.dirname(parent) };
}

export function createUiPageControllerFixture(target: 'editor' | 'runtime' | 'text-inspector') {
  const { title, actorId, actor, firstId, first, secondId, second, initialVolume, parameter, customName, ids } = controllerQa;
  const project = createProject(title);
  project.id = 'qa_ui_page_controllers';
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.playerDefaults = { textSpeed: 0, fullscreen: false, windowSize: '1280x720', musicVolume: initialVolume };
  project.ui.pages = { say: { showQuickMenu: false }, preferences: { layout: 'custom' }, save: { layout: 'custom' } };
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  project.characters.push({ id: actorId, name: actor, color: '#f3deb4', expressions: [] });
  passage.lines = [{ id: firstId, speakerId: actorId, text: first, actions: [] }, { id: secondId, text: second, actions: [] }];
  project.variables.push({ id: parameter.id, name: parameter.name, type: 'string', initial: parameter.initial, persistent: false });

  const object = (id: string, page: UiComponent['page'], name: string, routes: UiControllerRoute[]): UiComponent => ({
    id, page, name, kind: 'panel', text: '', objectRoot: true, x: .02, y: .02, width: .12, height: .06,
    ...(target === 'runtime' ? { controller: { version: 1, routes } } : {}),
  });
  const button = (id: string, page: UiComponent['page'], text: string, x: number, y: number, action?: UiComponent['action']): UiComponent => ({
    id, page, kind: 'button', name: text, text, x, y, width: .22, height: .10, action,
  });
  const text = (id: string, page: UiComponent['page'], name: string, value: string, x: number, y: number, width: number): UiComponent => ({
    id, page, kind: 'text', name, text: value, x, y, width, height: .09, style: { fontSize: 28, textColor: '#f6ebcf', align: 'left' },
  });

  project.ui.components = [
    object(ids.title, 'main', '标题路由对象', [{ kind: 'action', action: 'start', targetId: ids.start }, { kind: 'action', action: 'preferences', targetId: ids.preferences }]),
    button(ids.start, 'main', '启程去渡口', .18, .25),
    button(ids.spare, 'main', '备用启程按钮', .48, .25),
    button(ids.preferences, 'main', '打开渡口设置', .52, .43),
    object(ids.say, 'say', '对白路由对象', [{ kind: 'text', binding: 'speaker', targetId: ids.speaker }, { kind: 'text', binding: 'dialogue', targetId: ids.body }, { kind: 'stage', targetId: ids.stage }]),
    text(ids.speaker, 'say', '独立姓名文字', '', .20, .62, .25),
    text(ids.body, 'say', '原正文文字', '原正文占位', .12, .76, .74),
    { ...object(ids.alternateObject, 'say', '另一个正文对象', []), controller: undefined, x: .18, y: .90, width: .64, height: .09 },
    { ...text(ids.alternate, 'say', '备用正文文字', '', 0, 0, 1), height: 1, objectId: ids.alternateObject },
    { ...object(ids.stage, 'say', '空舞台对象', []), controller: undefined, x: .125, y: .0625, width: .5, height: .5 },
    button(ids.openCustom, 'say', '打开渡口登记', .68, .18),
    button(ids.openSave, 'say', '打开渡口存档', .68, .32, 'save'),
    button(ids.openSettings, 'say', '打开渡口设置', .68, .46, 'preferences'),
    object(ids.settings, 'preferences', '设置路由对象', [{ kind: 'preference', preference: 'musicVolume', targetId: ids.slider }, { kind: 'action', action: 'return', targetId: ids.settingsBack }, { kind: 'input', parameterId: parameter.id, targetId: ids.customInput }]),
    { ...object(ids.sliderObject, 'preferences', '独立音量对象', []), controller: undefined, x: .20, y: .28, width: .53, height: .17 },
    { id: ids.slider, page: 'preferences', kind: 'preference', objectId: ids.sliderObject, name: '独立音量区', text: '渡口音乐音量', x: 0, y: 0, width: 1, height: 1, slider: { showLabel: true, showPercentage: true } },
    { ...object(ids.inputObject, 'preferences', '独立输入对象', []), controller: undefined, x: .20, y: .49, width: .52, height: .10 },
    { id: ids.customInput, page: 'preferences', kind: 'preferenceChoice', objectId: ids.inputObject, name: '独立暗号输入区', text: '', x: 0, y: 0, width: 1, height: 1, input: { maxLength: 16, placeholder: '输入渡口暗号' } },
    button(ids.settingsBack, 'preferences', '返回渡口标题', .18, .69),
    object(ids.saves, 'save', '存读档路由对象', [{ kind: 'view', view: 'saveSlots', targetId: ids.slots }, { kind: 'action', action: 'return', targetId: ids.savesBack }]),
    { id: ids.slots, page: 'save', kind: 'panel', name: '独立存档区域', text: '', x: .125, y: .125, width: .75, height: .625, list: { columns: 2, rows: 2, captionMode: 'story' } },
    button(ids.savesBack, 'save', '关闭渡口存档', .18, .82),
    button(ids.historyBack, 'history', '旧版历史返回按钮', .68, .78, 'return'),
  ];

  const custom = createCustomUiPage(project, customName);
  custom.opening = { presentation: 'page', input: 'block', wait: false };
  const close = custom.components.find(component => component.kind === 'button');
  assert.ok(close);
  custom.components.push(
    object(ids.custom, 'custom', '登记路由对象', [{ kind: 'display', property: 'text', parameterId: parameter.id, targetId: ids.customText }]),
    text(ids.customText, 'custom', '独立暗号文字', '暗号占位', .25, .56, .48),
  );
  if (target === 'text-inspector') {
    const { speakerTarget, opacity, port } = textInspectorQa;
    project.variables.push({ ...opacity, type: 'number', persistent: false });
    const body = project.ui.components.find(component => component.id === ids.body)!;
    body.binding = 'dialogue';
    body.propertyControls = { opacity: { mode: 'follow', parameterId: opacity.id } };
    project.ui.components.push(text(speakerTarget, 'say', '控制器姓名文字', '备用姓名', .17, .48, .31));
    custom.components.push(text(port.target, 'custom', '登记页标题文字', '标题占位', .25, .13, .50));
    (project.ui.pageInterfaces ??= {})[custom.id] = {
      version: 1,
      inputs: [{ id: port.id, name: port.name, direction: 'input', dataType: 'string', defaultValue: port.initial, required: false }],
      outputs: [],
    };
    addUiTextReceiverFixture(project);
  }
  connectPageToButton(project, custom.id, 'ui:say', ids.openCustom, 'replace', false, true);
  requireProjectFormat(project, 14);
  return { project: projectSchema.parse(project), ids, custom: { id: custom.id, closeId: close.id } };
}
