import { gameDataStack, gameDataEntry, gameListData, gameListEntry } from './game-data';
import type { GameDataKey, GameListKey, Project, UiComponent } from './model';
import { templatePage } from './ui-component-templates';
import { insertUiAuthoringObject } from './ui-object-recipes';
import { uiRepeatProblem, uiRepeatSiblings } from './ui-repeat';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';

type ActionFields = { title: GameDataKey; enabled?: GameDataKey };
type StatusFields = { source: GameDataKey } | { text: string; name: string; visible: GameDataKey };
type RowRecipe = { layout: 'textColumns' } | ({ layout: 'action' } & ActionFields) | ({ layout: 'thumbnailAction'; status: StatusFields } & ActionFields);
const rowRecipes: Record<GameListKey, RowRecipe> = {
  history: { layout: 'textColumns' },
  choices: { layout: 'action', title: 'choiceText', enabled: 'choiceEnabled' },
  saveSlots: { layout: 'thumbnailAction', title: 'saveSlotLabel', status: { source: 'saveSlotTime' } },
  galleryEntries: { layout: 'thumbnailAction', title: 'galleryTitle', status: { name: '锁定提示', text: '未解锁', visible: 'galleryLocked' } },
};

export function addUiRepeatContent(project: Project, rowId: string): string[] {
  const siblings = uiRepeatSiblings(project, rowId);
  const row = siblings.find(component => component.id === rowId);
  if (!row?.repeat) throw new Error('请先为面板选择要重复的数据。');
  const problem = uiRepeatProblem(siblings, row);
  if (problem) throw new Error(problem);
  const pageId = project.ui.customPages.find(page => page.components.some(component => component.id === rowId))?.id ?? 'ui:' + row.page;
  const page = templatePage(project, pageId);
  if (!page) throw new Error('当前页面或方案已不存在。');
  const list = gameListEntry(row.repeat.source), recipe = rowRecipes[list.key];
  const componentIds: string[] = [];
  const componentStart = page.local.length, variableStart = project.variables.length, originalFormat = project.schemaVersion;
  const follow = (key: GameDataKey) => ({ mode: 'follow' as const, stack: gameDataStack(key) });
  const add = (kind: 'button' | 'image' | 'text', options: Partial<UiComponent>) => {
    const start = page.local.length;
    const object = insertUiAuthoringObject(project, pageId, kind, { parentId: rowId, childLayer: 'foreground', ...options });
    const member = page.local.slice(start).find(component => component.objectId === object.id && component.kind === kind);
    if (!member) throw new Error('新建记录对象缺少所需的组件。');
    componentIds.push(member.id);
  };
  try {
    if (recipe.layout === 'textColumns') {
      const values = gameListData(list.key).filter(entry => entry.type === 'string');
      const short = values.filter(entry => entry.key !== list.grows), share = short.length ? .22 : 0;
      for (const entry of values) {
        const growing = entry.key === list.grows, column = short.indexOf(entry);
        add('text', { name: entry.name, text: String(entry.sample), x: growing ? short.length * share + .02 : column * share, y: 0,
          width: growing ? 1 - short.length * share - .02 : share - .02, height: 1, style: { align: growing ? 'left' : 'right' }, propertyControls: { text: follow(entry.key) } });
      }
    } else {
      if (!list.action) throw new Error(`「${list.name}」没有提供本行操作。`);
      if (recipe.layout === 'thumbnailAction') add('image', { name: '本行缩略图', recordImage: 'thumbnail', assetId: undefined, text: '', x: .02, y: .05, width: .3, height: .9 });
      const rect = recipe.layout === 'thumbnailAction' ? { x: .35, y: .03, width: .62, height: .5 } : { x: 0, y: 0, width: 1, height: 1 };
      add('button', { name: list.action.name, text: String(gameDataEntry(recipe.title).sample), ...rect, action: undefined, recordAction: list.action.id,
        propertyControls: { text: follow(recipe.title), ...(recipe.enabled ? { enabled: follow(recipe.enabled) } : {}) } });
      if (recipe.layout === 'thumbnailAction') {
        const status = recipe.status;
        const content: Partial<UiComponent> = 'source' in status ? { name: gameDataEntry(status.source).name, text: gameDataEntry(status.source).name, propertyControls: { text: follow(status.source) } }
          : { name: status.name, text: status.text, propertyControls: { visible: follow(status.visible) } };
        add('text', { ...content, x: .35, y: .58, width: .62, height: .38 });
      }
    }
    requireProjectFormat(project, pageAndBindingFormat(project));
    return componentIds;
  } catch (error) {
    page.local.splice(componentStart);
    project.variables.splice(variableStart);
    project.schemaVersion = originalFormat;
    throw error;
  }
}
