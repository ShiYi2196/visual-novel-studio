import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, projectSchema, type BlueprintGraph, type Project } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createDataDialogPage } from '../../src/core/ui-data-dialog-template';
import { confirmationMessageParameter, defaultConfirmationPageId } from '../../src/core/ui-confirmation';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import { setUiTransformInput } from '../../src/core/ui-transform-binding';
import { updateUiButtonActionSlot } from '../../src/core/ui-click-steps-authoring';
import type { UiClickStep } from '../../src/core/ui-interaction-stack-schema';
import { validateProject } from '../../src/core/validate';
import type { UiValueStack } from '../../src/core/ui-value-stack-schema';

const titleStyle = { align: 'center' as const, textColor: '#f4f8ff', fontSize: 30 };
const buttonStyle = { ...titleStyle, background: '#17695f', hoverBackground: '#20887b', pressedBackground: '#11554f', radius: 10 };
const fieldVisits = 'field_visits';
const routeOpen = 'route_open';
const branchResult = 'branch_result';
const conditionResult = 'condition_result';
const launchResult = 'launch_result';

function routeStack(): UiValueStack {
  return { version: 1, type: 'boolean', base: { kind: 'variable', variableId: routeOpen } };
}

function promptStack(): UiValueStack {
  return {
    version: 1,
    type: 'string',
    base: {
      kind: 'template',
      parts: [
        '当前记录 ',
        { kind: 'variable', variableId: fieldVisits },
        ' · ', { kind: 'variable', variableId: branchResult },
      ],
    },
  };
}

function countStack(): UiValueStack {
  return {
    version: 1,
    type: 'number',
    base: { kind: 'variable', variableId: fieldVisits },
    modifiers: [
      { id: 'add_confirmation_offset', kind: 'number', operation: 'add', value: 10 },
      { id: 'limit_confirmation_count', kind: 'clamp', min: 0, max: 99 },
    ],
  };
}

function placementStack(): UiValueStack {
  return {
    version: 1,
    type: 'uiTransform',
    base: {
      kind: 'select',
      condition: { kind: 'variable', variableId: routeOpen },
      whenTrue: {
        kind: 'literal',
        value: { x: .1, y: .025, width: .55, height: .43, anchorX: .5, anchorY: .5, pivotX: .5, pivotY: .5 },
      },
      whenFalse: {
        kind: 'literal',
        value: { x: -.12, y: -.015, width: .64, height: .49, anchorX: .5, anchorY: .5, pivotX: .5, pivotY: .5 },
      },
    },
    modifiers: [{ id: 'shift_confirmation_window', kind: 'transform', operation: 'offset', value: { x: .025 } }],
  };
}

function addDialogInputs(project: Project, pageId: string) {
  const definition = project.ui.pageInterfaces![pageId];
  definition.inputs.push(
    { id: 'snapshot_count', name: '当前记录数', direction: 'input', dataType: 'number', required: true },
    { id: 'route_open', name: '北航道开放', direction: 'input', dataType: 'boolean', required: true },
    { id: 'placement', name: '弹窗位置与大小', direction: 'input', dataType: 'uiTransform', required: true },
  );
}

function renameDialogActions(project: Project, pageId: string, labels: readonly [string, string, string]) {
  const page = project.ui.customPages.find(item => item.id === pageId)!;
  const actions = project.ui.pageInterfaces![pageId].dialogActions!;
  const oldLabels = actions.map(action => action.label);
  actions.forEach((action, index) => { action.label = labels[index]; });
  for (const root of page.components.filter(component => component.objectRoot && oldLabels.includes(component.name ?? ''))) {
    const index = oldLabels.indexOf(root.name ?? '');
    root.name = labels[index];
    for (const component of page.components.filter(item => item.objectId === root.id)) {
      if (component.kind === 'text') component.text = labels[index];
      if (component.kind === 'button' && component.tooltip === oldLabels[index]) component.tooltip = labels[index];
    }
  }
}

function addDialogSnapshot(project: Project, pageId: string, windowRootId: string) {
  insertUiObject(project, pageId, 'text', {
    name: '页面快照', parentId: windowRootId, x: .08, y: .47, width: .84, height: .15,
    text: '', style: { ...titleStyle, textBox: 'caption', fontSize: 22 },
    propertyControls: {
      text: {
        mode: 'follow',
        stack: {
          version: 1, type: 'string',
          base: {
            kind: 'template',
            parts: [
              '页面快照 ',
              { kind: 'pageInput', pageId, parameterId: 'snapshot_count' },
              ' · 北航道开放：',
              { kind: 'pageInput', pageId, parameterId: 'route_open' },
            ],
          },
        },
      },
    },
  });
  setUiTransformInput(project, pageId, windowRootId, { pageId, parameterId: 'placement' });
}

function addRouteReview(project: Project, sourceId: string) {
  const pageId = 'route_review';
  project.assets = ['one', 'two', 'cancel'].map(id => ({ id, name: id, kind: 'image', path: `assets/${id}.png` }));
  project.ui.pageInterfaces![sourceId].outputs.push({ id: 'picture', name: '航线图', direction: 'output', dataType: 'asset', required: false });
  for (const graph of project.blueprints.filter(item => item.uiPageId === sourceId)) {
    for (const node of graph.nodes.filter(item => item.type === 'finishDataDialog')) node.properties.out_picture = node.properties.actionId;
  }
  project.ui.customPages.push({ id: pageId, name: '核对航线', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [] });
  project.ui.pageInterfaces![pageId] = { version: 1, inputs: [confirmationMessageParameter(),
    { id: 'cover', name: '航线图', direction: 'input', dataType: 'asset', required: true },
  ], outputs: [] };
  insertUiObject(project, pageId, 'image', {
    name: '遮罩', x: 0, y: 0, width: 1, height: 1, imageMode: 'color', style: { background: '#050c18d9' },
  });
  const panel = insertUiObject(project, pageId, 'image', {
    name: '核对航线', x: .225, y: .14, width: .55, height: .72, imageMode: 'color',
    style: { background: '#172b42', borderColor: '#486681', borderWidth: 2, radius: 18 },
  });
  const picture = insertUiObject(project, pageId, undefined, { name: '航线风景', parentId: panel.id, x: .05, y: .06, width: .9, height: .54 });
  const image = addUiObjectComponent(project, pageId, picture.id, 'image', { imageMode: 'image', style: { imageFit: 'cover' } });
  panel.controller = { version: 1, routes: [{ kind: 'pageInput', pageId, parameterId: 'cover', property: 'asset', targetId: image.id }] };
  insertUiObject(project, pageId, 'text', {
    name: '航线说明', parentId: panel.id, x: .04, y: .61, width: .92, height: .15, text: '', style: { ...titleStyle, fontSize: 26 },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId, parameterId: 'message' } } } },
  });
  const answer = { parentId: panel.id, y: .785, width: .38, height: .15 };
  insertUiObject(project, pageId, 'button', { ...answer, x: .09, action: 'confirmYes', text: '打开读档', style: buttonStyle });
  insertUiObject(project, pageId, 'button', { ...answer, x: .53, action: 'confirmNo', text: '取消', style: { ...buttonStyle, background: '#38536e' } });
  return pageId;
}

function addTitleButton(project: Project, text: string, action: 'load' | 'start', x: number) {
  const root = insertUiObject(project, 'ui:main', 'button', {
    name: text, text, x, y: .48, width: .3, height: .12, action, style: buttonStyle,
  });
  return project.ui.components.find(component => component.objectId === root.id && component.kind === 'button')!;
}

function addDialogueControls(project: Project) {
  insertUiObject(project, 'ui:say', 'text', {
    name: '正文', binding: 'dialogue', x: .1, y: .73, width: .8, height: .2,
    text: '', style: { ...titleStyle, fontSize: 26 },
  });
  insertUiObject(project, 'ui:say', 'button', {
    name: '回退上一句', text: '回退上一句', x: .72, y: .08, width: .2, height: .1, action: 'rollback', style: buttonStyle,
  });
}

function addResultGraph(project: Project, name: string, values: readonly [string, number | boolean | string][]): BlueprintGraph {
  const graph = createBlueprintGraph('function', name);
  let previous = graph.nodes[0];
  for (const [variableId, value] of values) {
    const write = blueprintNodeDefaults('setVariable', graph.nodes.length);
    write.name = '写入 ' + variableId;
    write.properties = { scope: 'project', variableId, value };
    graph.nodes.push(write);
    const problem = connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', write.id, 'exec_in');
    assert.equal(problem, undefined, problem);
    previous = write;
  }
  project.blueprints.push(graph);
  return graph;
}

function blueprintStep(id: string, graphId: string) {
  return { id, kind: 'blueprint' as const, graphId };
}

function dialogCall(pageId: string) {
  return {
    id: 'ask_' + pageId,
    kind: 'dialog' as const,
    pageId,
    inputs: { prompt: promptStack(), snapshot_count: countStack(), route_open: routeStack(), placement: placementStack() },
  };
}

function routeCondition(id: string, whenOpen: UiClickStep, whenClosed: UiClickStep): UiClickStep {
  return {
    id,
    kind: 'condition',
    condition: routeStack(),
    branches: [
      { value: true, steps: [whenOpen] },
      { value: false, steps: [whenClosed] },
    ],
  };
}

export function createDialogBranchesProject(waitForAnswer = false): Project {
  const project = createProject('航标读取与启程确认');
  project.ui.background = '#102337';
  project.ui.pages = { main: { layout: 'custom' }, say: { layout: 'custom' } };
  project.variables = [
    { id: fieldVisits, name: '航标记录数', type: 'number', initial: 2, persistent: false },
    { id: 'chosen_quantity', name: '选择数量', type: 'number', initial: 0, persistent: false },
    { id: routeOpen, name: '北航道开放', type: 'boolean', initial: false, persistent: false },
    { id: branchResult, name: '读取结果', type: 'string', initial: '尚未读取', persistent: false },
    { id: conditionResult, name: '条件分流', type: 'string', initial: '尚未分流', persistent: false },
    { id: launchResult, name: '启程结果', type: 'string', initial: '尚未选择', persistent: false },
  ];

  const readDialog = createDataDialogPage(project, '航线读取结果');
  const startDialog = createDataDialogPage(project, '新游戏启程确认');
  addDialogInputs(project, readDialog.pageId);
  addDialogInputs(project, startDialog.pageId);
  renameDialogActions(project, readDialog.pageId, ['读取航线一', '读取航线二', '取消读取']);
  renameDialogActions(project, startDialog.pageId, ['开始游戏', '暂不开始', '取消启程']);
  addDialogSnapshot(project, readDialog.pageId, readDialog.windowRootId);
  addDialogSnapshot(project, startDialog.pageId, startDialog.windowRootId);
  const reviewPageId = addRouteReview(project, readDialog.pageId);

  const readOne = addResultGraph(project, '读取航线一', [[fieldVisits, 4], [routeOpen, true], [branchResult, '航线一'], [launchResult, '尚未选择']]);
  const readTwo = addResultGraph(project, '读取航线二', [[fieldVisits, 9], [routeOpen, false], [branchResult, '航线二'], [launchResult, '尚未选择']]);
  const routeOpened = addResultGraph(project, '北航道开放条件', [[conditionResult, '开放条件']]);
  const routeClosed = addResultGraph(project, '北航道关闭条件', [[conditionResult, '关闭条件']]);
  const routeStartClosed = addResultGraph(project, '关闭航道拒绝启程', [[launchResult, '航道关闭，留在标题']]);
  const reviewStart = addResultGraph(project, '暂不启程分支', [[launchResult, '选择暂不启程']]);

  insertUiObject(project, 'ui:main', 'text', {
    name: '航程标题', text: project.name, x: .1, y: .16, width: .8, height: .15, style: { ...titleStyle, fontSize: 52 },
  });
  insertUiObject(project, 'ui:main', 'text', {
    name: '航程状态', text: '', x: .07, y: .68, width: .86, height: .12, style: { ...titleStyle, fontSize: 25 },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template', parts: [
      { kind: 'variable', variableId: branchResult }, ' · ', { kind: 'variable', variableId: conditionResult }, ' · ',
      { kind: 'variable', variableId: launchResult },
    ] } } } },
  });
  const readButton = addTitleButton(project, '读取航线', 'load', .175);
  const startButton = addTitleButton(project, '开始新游戏', 'start', .525);
  const remember = addResultGraph(project, '记录选择数量', [['chosen_quantity', 0]]);
  remember.exposedInputs = [blueprintPin('answer', '数量', 'input', 'number', -1)];
  const input = blueprintNodeDefaults('getInput');
  input.properties.inputId = 'answer';
  remember.nodes.push(input);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(remember, input.id, 'value', remember.nodes[1].id, 'value'), undefined);
  if (waitForAnswer) {
    const delay = blueprintNodeDefaults('delay', remember.nodes.length);
    delay.properties.seconds = 0.5;
    remember.nodes.push(delay);
    assert.equal(connectBlueprintPins(remember, remember.nodes[0].id, 'exec', delay.id, 'exec_in'), undefined);
    assert.equal(connectBlueprintPins(remember, delay.id, 'exec_out', remember.nodes[1].id, 'exec_in'), undefined);
  }
  updateUiButtonActionSlot(project, 'ui:main', readButton.id, plan => {
    plan.steps = [{
      ...dialogCall(readDialog.pageId),
      branches: [
        { value: 'cancel', steps: [{ id: 'stop_read', kind: 'stop' }] },
        { value: 'two', steps: [blueprintStep('read_two', readTwo.id)] },
        { value: 'one', steps: [blueprintStep('read_one', readOne.id)] },
      ],
    }, {
      id: 'review_route', kind: 'dialog', pageId: reviewPageId,
      inputs: {
        cover: { version: 1, type: 'asset', base: { kind: 'stepOutput', stepId: 'ask_' + readDialog.pageId, outputId: 'picture' } },
        message: { version: 1, type: 'string', base: { kind: 'template', parts: [
          '已选航线 ', { kind: 'stepOutput', stepId: 'ask_' + readDialog.pageId, outputId: 'quantity' },
          '，共 ', { kind: 'variable', variableId: fieldVisits }, ' 条记录。打开读档列表吗？',
        ] } },
      },
    }, { ...blueprintStep('remember', remember.id), inputs: { answer: { version: 1, type: 'number',
      base: { kind: 'stepOutput', stepId: 'ask_' + readDialog.pageId, outputId: 'quantity' } } } },
    routeCondition('route_read', blueprintStep('route_open', routeOpened.id), blueprintStep('route_closed', routeClosed.id)),
    { id: 'load_after_read', kind: 'builtin', action: 'load' }];
  });
  updateUiButtonActionSlot(project, 'ui:main', startButton.id, plan => {
    const startCondition = routeCondition('route_start', { kind: 'sequence', id: 'start_open', steps: [
      { id: 'review_start_open', kind: 'dialog', pageId: defaultConfirmationPageId, inputs: {
        message: { version: 1, type: 'string', base: { kind: 'template', parts: [
          '即将从', { kind: 'variable', variableId: branchResult }, '启程。确认开始游戏吗？',
        ] } },
      } },
      { id: 'start_game', kind: 'builtin', action: 'start' },
    ] }, blueprintStep('start_closed', routeStartClosed.id));
    plan.steps = [{
      ...dialogCall(startDialog.pageId),
      branches: [
        { value: 'two', steps: [blueprintStep('review_start', reviewStart.id)] },
        { value: 'cancel', steps: [{ id: 'stop_start', kind: 'stop' }] },
        { value: 'one', steps: [startCondition] },
      ],
    }];
  });

  addDialogueControls(project);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = ['第一句：新的航程开始。', '第二句：船已驶出港湾。', '第三句：北航道出现在海图上。'].map((text, index) => ({
    id: `dialog_branch_${index + 1}`, text, actions: [], textPresentation: { speed: 'instant' },
  }));
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}
