import { createProject, projectSchema, type GameListKey } from '../../src/core/model';
import { insertUiObject } from '../../src/core/ui-objects';
import { addUiRepeatContent } from '../../src/core/ui-repeat-authoring';
import { createDataDialogPage } from '../../src/core/ui-data-dialog-template';
import { updateUiButtonActionSlot } from '../../src/core/ui-click-steps-authoring';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';

export function recordPagesProject() {
  const project = createProject('潮声手记');
  project.ui.background = '#102337';
  project.ui.pages = { main: { layout: 'custom' }, save: { layout: 'custom' }, history: { layout: 'custom' }, gallery: { layout: 'custom' } };
  const style = { fontSize: 32, textColor: '#f2f6ff', align: 'center' as const };
  insertUiObject(project, 'ui:main', 'text', { name: '标题', text: project.name, x: .2, y: .16, width: .6, height: .18, style: { ...style, fontSize: 58 } });
  for (const [index, action] of (['start', 'load', 'gallery'] as const).entries()) {
    const name = ['开始航程', '读取记录', '航程回忆'][index];
    insertUiObject(project, 'ui:main', 'button', { name, text: name, action, x: .32, y: .39 + index * .15, width: .36, height: .11,
      style: { ...style, background: '#236260', radius: 12 } });
  }
  for (const [index, id] of ['harbor', 'bay', 'night', 'river'].entries()) {
    project.assets.push({ id, name: ['港口', '海湾', '夜色', '江畔'][index], kind: 'image', path: `assets/${id}.png` });
  }
  const list = (source: GameListKey, pageId: string, name: string) => {
    insertUiObject(project, pageId, 'text', { text: name, name, x: .1, y: .09, width: .8, height: .1, style: { ...style, fontSize: 41 } });
    const area = insertUiObject(project, pageId, undefined, { name: '记录区', x: .12, y: .23, width: .76, height: .65 });
    const modes: (('save' | 'load') | undefined)[] = source === 'saveSlots' ? ['save', 'load'] : [undefined];
    for (const mode of modes) {
      const row = insertUiObject(project, pageId, undefined, { name: mode ? (mode === 'save' ? '保存行' : '读取行') : '记录',
        parentId: area.id, x: .02, y: 0, width: .96, height: source === 'history' ? .13 : .42, ...(mode ? { saveMode: mode } : {}) });
      row.repeat = { source, scrollbar: true, gap: 16, ...(mode ? { pageSize: mode === 'save' ? 1 : 2 } : source === 'galleryEntries' ? { pageSize: 2 } : {}) };
      if (mode) row.list = { pageCount: mode === 'save' ? 4 : 1 };
      if (source === 'galleryEntries') row.list = { galleryGroups: [
        { id: 'coast', name: '沿岸风景', assetIds: ['harbor', 'bay'] },
        { id: 'dark', name: '夜色', assetIds: ['night'] },
        { id: 'water', name: '江畔', assetIds: ['river'] },
      ] };
      addUiRepeatContent(project, row.id);
    }
  };
  list('history', 'ui:history', '航程回顾');
  list('saveSlots', 'ui:save', '航程记录');
  list('galleryEntries', 'ui:gallery', '航程收藏');
  const { pageId } = createDataDialogPage(project, '选择回忆');
  const page = project.ui.customPages.find(item => item.id === pageId)!;
  const actions = project.ui.pageInterfaces![pageId].dialogActions!;
  for (const [index, label] of ['剧情流程图', '航程收藏'].entries()) {
    for (const part of page.components) if (part.kind === 'text' && part.text === actions[index].label) part.text = label;
    actions[index].label = label;
  }
  const opener = project.ui.components.find(item => item.kind === 'button' && item.action === 'gallery')!;
  updateUiButtonActionSlot(project, 'ui:main', opener.id, plan => {
    plan.steps = [{ id: 'choose_view', kind: 'dialog', pageId, inputs: { prompt: { version: 1, type: 'string', base: { kind: 'literal', value: '要查看哪一种回忆？' } } },
      branches: [
        { value: 'one', steps: [{ id: 'show_map', kind: 'builtin', action: 'flowchart' }] },
        { value: 'two', steps: [{ id: 'show_pictures', kind: 'builtin', action: 'gallery' }] },
        { value: 'cancel', steps: [{ id: 'stay', kind: 'stop' }] },
      ] }];
  });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.flowchart = { visible: true, name: '清晨的码头' };
  passage.lines = ['我们在清晨抵达码头。', '天空渐渐亮起来。', '帆船离开了海湾。', '潮水带走了我们的脚印。',
    '沿着海岸往北走，能看到第一座灯塔。', '这里曾经是一座小渔村，石板路通向岸边。'.repeat(10), '风向变了。', '远处的灯塔亮了。', '继续出航。'].map((text, index) => ({
    id: `log_${index}`, text, textPresentation: { speed: 'instant' },
    actions: index === 0 ? [{ kind: 'unlock', assetId: 'harbor' }, { kind: 'unlock', assetId: 'bay' }] : [],
  }));
  requireProjectFormat(project, pageAndBindingFormat(project));
  return projectSchema.parse(project);
}
