import { newStartupPage } from '../../src/core/game-flow';
import { addGameFlowStep } from '../../src/core/game-flow-graph';
import { createProject, projectSchema } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createDataDialogPage } from '../../src/core/ui-data-dialog-template';
import { insertUiObject } from '../../src/core/ui-objects';

export function recordPageDeleteProject(showDelete: boolean) {
  const project = createProject('灯塔航行记录');
  project.ui.pages = { main: { layout: 'custom' }, save: { layout: 'custom' } };
  project.ui.background = '#132236';
  project.variables.push({ id: 'details', name: '显示详细提示', type: 'boolean', initial: true, persistent: false });
  const style = { align: 'center' as const, fontSize: 24, background: '#285c63', radius: 8 };
  insertUiObject(project, 'ui:main', 'button', { action: 'start', text: '开始航行', x: .32, y: .36, width: .36, height: .1, style });
  insertUiObject(project, 'ui:main', 'button', { action: 'load', text: '读取记录', x: .32, y: .52, width: .36, height: .1, style });
  insertUiObject(project, 'ui:save', 'text', { text: '航行记录', x: .08, y: .12, width: .5, height: .09 });
  insertUiObject(project, 'ui:save', 'saveSlots', { name: '航行记录', x: .08, y: .25, width: .84, height: .52,
    list: { columns: 3, rows: 1, pageCount: 3, fixedAutoSlot: true, navigation: 'bottom', gapX: 16, gapY: 18,
      number: { x: .03, y: .04, width: .23, height: .12 }, showDelete, thumbnailFit: 'contain' } });
  insertUiObject(project, 'ui:save', 'button', { action: 'return', text: '返回', x: .8, y: .83, width: .12, height: .08, style });

  const { pageId } = createDataDialogPage(project, '确认删除航行记录');
  const dialog = project.ui.customPages.find(item => item.id === pageId)!;
  const actions = project.ui.pageInterfaces![pageId].dialogActions!;
  for (const [index, label] of ['保留存档', '确定删除', '取消'].entries()) {
    const original = actions[index].label;
    for (const part of dialog.components) {
      if (part.name === original) part.name = label;
      if (part.text === original) part.text = label;
      if (part.tooltip === original) part.tooltip = label;
    }
    actions[index].label = label;
  }
  project.ui.confirmation = { routes: { deleteSave: {
    pageId, acceptActionId: 'two', when: { version: 1, type: 'boolean', base: { kind: 'variable', variableId: 'details' } },
    inputs: { prompt: { version: 1, type: 'string', base: { kind: 'template', parts: [
      '确定删除第 ', { kind: 'system', field: 'slotPage' }, ' 页第 ', { kind: 'system', field: 'slotIndex' },
      ' 格的存档吗？\n', { kind: 'system', field: 'slotTitle' },
    ] } } },
  } } };
  addGameFlowStep(project, 'beforeNewGame', { ...newStartupPage(project, 'ui:save'), id: 'read_only' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'harbor', text: '潮水渐退，航标亮了。', textPresentation: { speed: 'instant' }, actions: [] }];
  const end = passage.next;
  passage.next = 'channel';
  project.nodes.push({ id: 'channel', kind: 'choice', sceneId: passage.sceneId, name: '航道', x: 530, y: 320,
    prompt: '选择一条航道。', choices: [{ id: 'east', text: '向东', target: end }, { id: 'west', text: '向西', target: end }] });
  requireProjectFormat(project, pageAndBindingFormat(project));
  return projectSchema.parse(project);
}
