import assert from 'node:assert/strict';
import { gameDataStack } from '../../src/core/game-data';
import { createProject, projectSchema, type Project } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { confirmationMessageParameter } from '../../src/core/ui-confirmation';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import { setUiTransformInput } from '../../src/core/ui-transform-binding';
import { validateProject } from '../../src/core/validate';

const pageId = 'harbor_confirm';
const caption = { align: 'center' as const, textColor: '#f4f8ff', fontSize: 26 };
const button = { ...caption, background: '#17695f', hoverBackground: '#20887b', pressedBackground: '#11554f', radius: 10 };

function addConfirmation(project: Project) {
  project.ui.customPages.push({
    id: pageId, name: '确认航程', modal: true, opening: uiPageOpeningPresets.dialog.value,
    cancellation: { backdrop: false }, components: [],
  });
  project.ui.pageInterfaces = {
    [pageId]: {
      version: 1, outputs: [], inputs: [
        confirmationMessageParameter(),
        { id: 'placement', name: '窗口位置与大小', direction: 'input', dataType: 'uiTransform', required: true },
        { id: 'port', name: '出发港', direction: 'input', dataType: 'string', required: false, defaultValue: '南港' },
        { id: 'count', name: '航海记录数', direction: 'input', dataType: 'number', required: false, defaultValue: 9 },
        { id: 'guided', name: '有领航员', direction: 'input', dataType: 'boolean', required: false, defaultValue: true },
      ],
    },
  };
  const input = (parameterId: string) => ({ kind: 'pageInput' as const, pageId, parameterId });
  insertUiObject(project, pageId, 'image', {
    name: '遮罩', x: 0, y: 0, width: 1, height: 1, imageMode: 'color', style: { background: '#06101cc9' },
  });
  const panel = insertUiObject(project, pageId, 'image', {
    name: '航程窗口', x: .25, y: .25, width: .5, height: .5, imageMode: 'color',
    style: { background: '#233b56', borderColor: '#64839b', borderWidth: 2, radius: 16 },
  });
  setUiTransformInput(project, pageId, panel.id, { pageId, parameterId: 'placement' });
  const line = { parentId: panel.id, x: .05, width: .9, height: .17 };
  insertUiObject(project, pageId, 'text', {
    ...line, y: .06, name: '询问', text: '等待航程', style: { ...caption, fontSize: 32 },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: input('message') } } },
  });
  insertUiObject(project, pageId, 'text', {
    ...line, y: .25, name: '航程摘要', text: '等待记录', style: caption,
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: {
      kind: 'template', parts: [input('port'), ' · 记录 ', input('count'), ' · 领航 ', input('guided')],
    } } } },
  });
  insertUiObject(project, pageId, 'text', {
    ...line, y: .42, text: '领航员已就位', style: { ...caption, fontSize: 22, textColor: '#ffdb91' },
    propertyControls: { visible: { mode: 'follow', stack: { version: 1, type: 'boolean', base: input('guided') } } },
  });
  const answer = { parentId: panel.id, y: .625, width: .3125, height: .25 };
  insertUiObject(project, pageId, 'button', { ...answer, x: .125, action: 'confirmYes', text: '确认', style: button });
  insertUiObject(project, pageId, 'button', {
    ...answer, x: .5625, action: 'confirmNo', text: '取消', style: { ...button, background: '#455d78', hoverBackground: '#53708f' },
  });
}

function addTitle(project: Project) {
  insertUiObject(project, 'ui:main', 'text', {
    x: .2, y: .2, width: .6, height: .15, text: project.name, style: { ...caption, fontSize: 60 },
  });
  const entry = { y: .5, width: .25, height: .125, style: button };
  insertUiObject(project, 'ui:main', 'button', {
    ...entry, x: .2, text: '读取记录', action: 'load',
    confirmBeforeClick: { pageId, inputs: {
      message: '读取上次的航海记录？', port: '北港', count: 3, guided: true,
      placement: { x: .55, y: .125, width: .4, height: .5 },
    } },
  });
  insertUiObject(project, 'ui:main', 'button', {
    ...entry, x: .55, text: '开始航程', action: 'start',
    confirmBeforeClick: { pageId, inputs: {
      message: '现在出航？', count: 0, guided: false,
      placement: { x: .05, y: .4, width: .5, height: .4 },
    } },
  });
}

function addRoutes(project: Project) {
  const routes = [
    { id: 'east', text: '循着灯火前进', result: '船靠上了东码头。' },
    { id: 'reef', text: '绕过海图上标出的暗礁，沿着防波堤向北航行，等到远处的两座灯塔同时亮起，再顺着潮水驶进水手们昨夜提到的那条狭窄水道，寻找失踪的引航船。', result: '水道尽头传来汽笛声。' },
    { id: 'island', text: '驶向海岛', result: '白色的海鸟掠过船头。' },
    { id: 'anchor', text: '抛锚等潮', result: '风渐渐停了。' },
    { id: 'bay', text: '进入浅湾', result: '潮水漫过了沙洲。' },
    { id: 'buoy', text: '检查浮标', result: '浮标上绑着一封信。' },
    { id: 'west', text: '循着灯火前进', result: '船靠上了西码头。' },
  ];
  const [, opening, ending] = project.nodes;
  project.nodes[1] = {
    id: opening.id, sceneId: opening.sceneId, name: '航线', kind: 'choice', x: 300, y: 120, prompt: '',
    choices: routes.map(({ id, text }) => ({ id, text, target: `route_${id}` })),
  };
  for (const [index, route] of routes.entries()) {
    project.nodes.push({
      id: `route_${route.id}`, sceneId: opening.sceneId, name: route.result, kind: 'passage', x: 600, y: index * 160,
      lines: [{ id: `arrival_${route.id}`, text: route.result, actions: [], textPresentation: { speed: 'instant' } }],
      next: route.id === 'east' ? opening.id : ending.id,
    });
  }
  ending.x = 900;

  insertUiObject(project, 'ui:choice', 'text', {
    x: .2, y: .1, width: .6, height: .1, text: '选择航线', style: { ...caption, fontSize: 36 },
  });
  const area = insertUiObject(project, 'ui:choice', undefined, { name: '航线列表', x: .2, y: .25, width: .6, height: .5 });
  const row = insertUiObject(project, 'ui:choice', undefined, { name: '一条航线', parentId: area.id, x: 0, y: 0, width: 1, height: .2 });
  row.repeat = { source: 'choices', gap: 12, scrollbar: true };
  const option = insertUiObject(project, 'ui:choice', 'image', {
    name: '航线按钮', parentId: row.id, x: .05, y: 0, width: .9, height: 1, imageMode: 'color',
    style: { background: '#254665', hoverBackground: '#17695f', pressedBackground: '#11554f', radius: 10 },
  });
  addUiObjectComponent(project, 'ui:choice', option.id, 'text', {
    text: '等待航线', style: { ...caption, textBox: 'caption' },
    propertyControls: { text: { mode: 'follow', stack: gameDataStack('choiceText') } },
  });
  addUiObjectComponent(project, 'ui:choice', option.id, 'button', {
    recordAction: 'activate', propertyControls: { enabled: { mode: 'follow', stack: gameDataStack('choiceEnabled') } },
  });
}

export function localInputsProject(): Project {
  const project = createProject('雾港航线');
  project.ui.background = '#102337';
  project.ui.pages = { main: { layout: 'custom' }, choice: { layout: 'custom' } };
  addConfirmation(project);
  addTitle(project);
  addRoutes(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}
