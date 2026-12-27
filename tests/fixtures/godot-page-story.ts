import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createCustomUiPage } from '../../src/core/game-flow';
import { saveGamePreset } from '../../src/core/game-presets';
import { createProject, newNode, projectSchema, type PassageNode, type Project } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { updateUiButtonClickPlan } from '../../src/core/ui-click-steps-authoring';
import { ensureUiClickEvent } from '../../src/core/ui-logic';
import { insertUiObject, uiObjectMembers } from '../../src/core/ui-objects';
import { validateProject } from '../../src/core/validate';
import { calculate } from './godot-ui-events';

const dialoguePageId = 'letter_paper';
const markers = { ordinary: '港口值班日志', letter: '灯塔来信 · 原文' };
const lines = {
  opening: '我打开值班室的收件箱。',
  letter: '如果今晚起雾，请替我点亮灯塔。',
  postscript: '附言：备用灯芯放在窗台上。',
  receipt: '信封背面写着寄件日期。',
  forecast: '气象台预报，今夜港口有雾。',
  closed: '我合上收件箱，记好了今晚的安排。',
  departure: '我带着灯芯，沿着石阶走向灯塔。',
};
const options = ['记下灯芯的位置', '只读信，不做记录'];

function addDialoguePages(project: Project) {
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: false } };
  project.ui.customPages.push({ id: dialoguePageId, name: '灯塔信笺', modal: true, components: [] });
  for (const [pageId, caption, paper, ink] of [
    ['ui:say', markers.ordinary, '#16465a', '#e5f7ff'],
    [dialoguePageId, markers.letter, '#ffda87', '#492812'],
  ] as const) {
    insertUiObject(project, pageId, 'text', {
      name: '页眉', text: caption, x: .25, y: .16, width: .5, height: .13,
      style: { background: paper, textColor: ink, fontSize: 38, align: 'center', radius: 12 },
    });
    insertUiObject(project, pageId, 'text', {
      name: '正文', text: '', binding: 'dialogue', x: .1, y: .7, width: .8, height: .2,
      style: { textColor: '#ffffff', fontSize: 32, align: 'center' },
    });
  }
}

function addStory(project: Project, pageId: string) {
  const sceneId = project.scenes[0].id;
  const call = newNode('minigame', sceneId);
  assert.ok(call.kind === 'minigame');
  const passage = (id: keyof typeof lines, next: string, left: number, top: number): PassageNode => ({
    id, kind: 'passage', name: lines[id], sceneId, x: left, y: top, next,
    lines: [{ id: `line_${id}`, text: lines[id], actions: [], textPresentation: { speed: 'instant' } }],
  });
  project.nodes = [
    { id: project.entryId, kind: 'start', name: '开始', sceneId, x: 40, y: 80, next: 'opening' },
    passage('opening', call.id, 320, 80),
    passage('closed', 'ending', 960, 80),
    { id: 'ending', kind: 'end', name: '结束', sceneId, x: 1280, y: 80 },
    passage('letter', 'read_note', 40, 360),
    { id: 'read_note', kind: 'call', name: '翻到附言', sceneId, x: 320, y: 360, target: 'postscript', next: 'decision' },
    passage('postscript', 'note_return', 320, 620),
    { id: 'note_return', kind: 'return', name: '读完附言', sceneId, x: 640, y: 620 },
    { id: 'decision', kind: 'choice', name: '读完来信', sceneId, x: 640, y: 360, prompt: '要记下来吗？', choices: [
      { id: 'copy', text: options[0], target: 'record_note' },
      { id: 'skip', text: options[1], target: 'letter_return' },
    ] },
    { id: 'record_note', kind: 'set', name: '记下位置', sceneId, x: 960, y: 360,
      variableId: 'notes', operation: 'add', value: 1, next: 'letter_return' },
    { id: 'letter_return', kind: 'return', name: '返回收件箱', sceneId, x: 1280, y: 360 },
    passage('receipt', 'receipt_return', 40, 880),
    { id: 'receipt_return', kind: 'return', name: '读完信封', sceneId, x: 320, y: 880 },
    passage('forecast', 'ending', 640, 880),
    passage('departure', 'ending', 960, 880),
  ];
  const preset = { id: 'check_mail', name: '查阅邮件', pageId, inputs: { report: 'receipt' } };
  saveGamePreset(project, preset);
  project.nodes.push({ ...call, name: preset.name, template: 'preset', presetId: preset.id, presetInputs: { report: 'forecast' },
    x: 640, y: 80, success: 'closed', failure: 'ending', cancel: 'ending' });
  return call.id;
}

export function pageStoryFixture() {
  const project = createProject('港口来信');
  project.variables = Object.entries({
    shows: '收件箱显示次数', opened: '拆信次数', returned: '读信返回次数', notes: '抄录次数',
    receipts: '信封核对次数', reports: '报告核对次数',
    stamp: '当前邮戳', stored_stamp: '拆信时的邮戳', stored_receipt: '拆信时的编号',
  }).map(([id, name]) => ({ id, name, type: 'number', initial: 0, persistent: false }));
  project.assets.push({ id: 'bell', name: '拆信提示声', kind: 'audio', category: 'sound', path: 'assets/bell.wav' });
  const page = createCustomUiPage(project, '值班室收件箱');
  const pageId = page.id;
  const close = page.components.find(component => component.kind === 'button')!;
  const graph = project.blueprints.find(item => item.uiPageId === pageId)!;
  project.ui.pageVariables = { [pageId]: [{ id: 'bookmarks', name: '书签数量', type: 'number', initial: 0 }] };
  project.ui.pageInterfaces = { [pageId]: { version: 1, outputs: [], inputs: [
    { id: 'report', name: '值班报告', direction: 'input', dataType: 'story', required: false, defaultValue: 'letter' },
  ] } };
  const callId = addStory(project, pageId);
  addDialoguePages(project);

  insertUiObject(project, pageId, 'text', {
    name: '收件箱状态', text: '', x: .1, y: .34, width: .8, height: .09,
    style: { align: 'center', fontSize: 26, textColor: '#ffda87' },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: {
      kind: 'template', parts: ['打开 ', { kind: 'variable', variableId: 'shows' }, ' 次 · 书签 ',
        { kind: 'pageState', pageId, variableId: 'bookmarks' }, ' 枚'],
    } } } },
  });
  function button(text: string, left: number) {
    const owner = insertUiObject(project, pageId, 'button', {
      text, name: text, action: undefined, x: left, y: .49, width: .2, height: .11,
      style: { background: '#20586a', hoverBackground: '#29768a', textColor: '#ffffff', fontSize: 26, radius: 9 },
    });
    return uiObjectMembers(page.components, owner.id).find(member => member.kind === 'button')!.id;
  }
  const buttons = {
    bookmark: button('夹入书签', .055), read: button('拆开来信', .285),
    review: button('核对值班报告', .515), jump: button('前往灯塔', .745), close: close.id,
  };
  calculate(graph, graph.nodes[0], 'shows', 'add', 1);
  calculate(graph, ensureUiClickEvent(project, graph, buttons.bookmark, pageId), 'bookmarks', 'add', 1, true);

  const review = ensureUiClickEvent(project, graph, buttons.review, pageId);
  const receipt = blueprintNodeDefaults('playStory', graph.nodes.length);
  Object.assign(receipt.properties, { mode: 'call', nodeId: 'receipt', dialoguePageId });
  const report = blueprintNodeDefaults('playStory', graph.nodes.length + 1);
  report.properties.mode = 'call';
  const input = blueprintNodeDefaults('getPageInput', graph.nodes.length + 2);
  input.properties = { pageId, parameterId: 'report' };
  graph.nodes.push(receipt, report, input);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, review.id, 'exec', receipt.id, 'exec_in'), undefined);
  const counted = calculate(graph, receipt, 'receipts', 'add', 1);
  assert.equal(connectBlueprintPins(graph, counted.id, 'exec_out', report.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, input.id, 'value', report.id, 'nodeId'), undefined);
  calculate(graph, report, 'reports', 'add', 1);

  const before = createBlueprintGraph('function', '记录拆信次数');
  const after = createBlueprintGraph('function', '记录返回次数');
  const countedOpen = calculate(before, before.nodes[0], 'opened', 'add', 1);
  before.exposedOutputs = [blueprintPin('receipt', '编号', 'output', 'number', -1)];
  const opened = blueprintNodeDefaults('getVariable');
  opened.properties.variableId = 'opened';
  const record = blueprintNodeDefaults('setOutput');
  record.properties.outputId = 'receipt';
  before.nodes.push(opened, record);
  calculate(after, after.nodes[0], 'returned', 'add', 1);
  project.blueprints.push(before, after);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(before, countedOpen.id, 'exec_out', record.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(before, opened.id, 'value', record.id, 'value'), undefined);
  updateUiButtonClickPlan(project, pageId, buttons.read, plan => {
    plan.steps = [
      { id: 'open_letter', kind: 'blueprint', graphId: before.id },
      { id: 'stamp_letter', kind: 'setVariable', variableId: 'stamp', value: {
        version: 1, type: 'number', base: { kind: 'variable', variableId: 'opened' },
        modifiers: [{ id: 'bonus', kind: 'number', operation: 'add', value: 10 }],
      } },
      { id: 'chime', kind: 'sound', asset: { version: 1, type: 'asset', base: { kind: 'resource', resource: 'asset', id: 'bell' } } },
      { id: 'next_stamp', kind: 'setVariable', variableId: 'stamp', value: { version: 1, type: 'number', base: { kind: 'literal', value: 20 } } },
      { id: 'read_letter', kind: 'playStory', mode: 'call', nodeId: 'letter', dialoguePageId },
      { id: 'remember_receipt', kind: 'setVariable', variableId: 'stored_receipt', value: {
        version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'open_letter', outputId: 'receipt' },
      } },
      { id: 'remember_stamp', kind: 'setVariable', variableId: 'stored_stamp', value: {
        version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'stamp_letter', outputId: 'value' },
      } },
      { id: 'put_back', kind: 'blueprint', graphId: after.id },
    ];
  });
  updateUiButtonClickPlan(project, pageId, buttons.jump, plan => {
    plan.steps = [
      { id: 'leave', kind: 'playStory', mode: 'jump', entry: { kind: 'passage', id: 'departure' } },
      { id: 'unexpected_return', kind: 'blueprint', graphId: after.id },
    ];
  });
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return {
    project: parsed,
    plan: { pageId, callId, dialoguePageId, title: page.name, buttons, markers, lines, options },
    shots: ['opening', 'bookmarked', 'letter', 'choice', 'returned', 'loaded', 'rollback', 'receipt', 'forecast', 'reviewed', 'closed', 'departure'],
  };
}
