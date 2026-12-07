import { makeId, type CustomUiPage, type Project, type UiDialogAction } from './model';
import { pageCallableProjectFormat, requireProjectFormat } from './project-format';
import { commitUiClickStepsEdit } from './ui-click-steps-authoring';
import { createUiEventGraph, ensureUiClickEvent, uiPageComponents } from './ui-logic';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from './blueprint';
import { insertUiAuthoringObject } from './ui-object-recipes';
import { uiPageOpeningPresets } from './ui-page-opening';
import { uiPageTheme } from './ui-page-settings';

const prompt = '请选择要领取的数量。';
const choices: readonly (UiDialogAction & { quantity?: number })[] = [
  { id: 'one', label: '领取 1 份', role: 'accept', quantity: 1 },
  { id: 'two', label: '领取 2 份', role: 'other', quantity: 2 },
  { id: 'cancel', label: '取消', role: 'cancel' },
];

export function createDataDialogPage(project: Project, name: string): { pageId: string; windowRootId: string } {
  if (project.ui.customPages.length >= 64) throw new Error('自定义页面数量已达到上限。');
  const label = name.trim();
  if (!label || label.length > 120) throw new Error('请输入数据弹窗名称，最多 120 字。');
  return commitUiClickStepsEdit(project, draft => {
    const pageId = makeId('custom_page');
    const page: CustomUiPage = { id: pageId, name: label, modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [] };
    draft.ui.customPages.push(page);
    (draft.ui.pageInterfaces ??= {})[pageId] = {
      version: 1,
      inputs: [{ id: 'prompt', name: '提示内容', direction: 'input', dataType: 'string', required: false, defaultValue: prompt }],
      outputs: [{ id: 'quantity', name: '数量', direction: 'output', dataType: 'number', required: false, defaultValue: 0 }],
      dialogActions: choices.map(({ id, label, role }) => ({ id, label, role })),
      confirmationAdapter: { version: 1, messageInputId: 'prompt' },
      callable: { category: '界面弹窗', description: '打开弹窗，等待玩家选择并返回数量。' },
    };
    insertUiAuthoringObject(draft, pageId, 'image', { name: '全屏遮罩', imageMode: 'color', x: 0, y: 0, width: 1, height: 1, layer: -1, style: { background: '#00000099' } });
    const theme = uiPageTheme(draft, pageId);
    const window = insertUiAuthoringObject(draft, pageId, 'image', { name: '弹窗窗口', imageMode: 'color', x: 0, y: 0, width: .53, height: .34,
      layout: { version: 1, anchorX: .5, anchorY: .5, pivotX: .5, pivotY: .5 }, style: { background: theme.background, borderColor: '#ffffff40', borderWidth: 1, radius: 14 } });
    insertUiAuthoringObject(draft, pageId, 'text', { name: '提示文字', parentId: window.id, text: prompt, x: .08, y: .12, width: .84, height: .44,
      style: { align: 'center', fontSize: 28, textBox: 'caption' }, propertyControls: { text: { mode: 'follow',
        stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId, parameterId: 'prompt' } } } } });
    const graph = createUiEventGraph(draft, pageId, label);
    choices.forEach((choice, index) => {
      const object = insertUiAuthoringObject(draft, pageId, 'button', { name: choice.label, text: choice.label, parentId: window.id, action: undefined,
        x: .065 + index * .3, y: .66, width: .27, height: .22, style: { fontSize: 22, radius: 8 } });
      const button = uiPageComponents(draft, pageId).find(component => component.objectId === object.id && component.kind === 'button');
      if (!button) throw new Error('弹窗按钮没有可接收点击的交互组件，未创建页面。');
      const event = ensureUiClickEvent(draft, graph, button.id, pageId);
      event.name = choice.label + ' · 点击时';
      const result = blueprintNodeDefaults('finishDataDialog');
      result.name = '返回 · ' + choice.label;
      result.properties = { pageId, actionId: choice.id, ...(choice.quantity === undefined ? {} : { out_quantity: choice.quantity }) };
      result.x = 450; result.y = event.y;
      graph.nodes.push(result);
      synchronizeBlueprintSignatures(draft);
      const problem = connectBlueprintPins(graph, event.id, 'exec', result.id, 'exec_in');
      if (problem) throw new Error(problem);
    });
    requireProjectFormat(draft, pageCallableProjectFormat);
    return { pageId, windowRootId: window.id };
  });
}
