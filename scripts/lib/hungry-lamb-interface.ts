import type { Project } from '../../src/core/model';
import { shareableFlowStyles, shareablePages, type ExtensionMetadata, type ExtensionSelection } from '../../src/core/extension-authoring';
import { projectGraphs } from '../../src/core/project-resources';
import { applyHungryLambDialogue } from './hungry-lamb-dialogue';
import { applyHungryLambFlow } from './hungry-lamb-flow';
import { applyHungryLambGallery } from './hungry-lamb-gallery';
import { applyHungryLambInterludes } from './hungry-lamb-interludes';
import { applyHungryLambSaves } from './hungry-lamb-saves';
import { applyHungryLambSettings } from './hungry-lamb-settings';
import type { HungryLambAssetLoader } from './hungry-lamb-source';
import { applyHungryLambTitle } from './hungry-lamb-title';

export const hungryLambLocal: ExtensionMetadata = {
  id: 'local.hungry-lamb-interface', name: '饿殍素材包', version: '1.1.2', author: '本机制作',
  description: '包含按用途整理的界面图、字体、音频和动画，11 张可编辑页面及其蓝图逻辑、2 个演出和 2 款剧情节点外观。标题音乐和对白继续提示分别跟随标题页和对话页。使用当前作品自己的剧本、设置、存档和鉴赏数据；不导入原作剧情或存档。',
  license: '仅在已获授权的本机范围使用。图片、字体、音乐和动画等素材归原权利人；不代表已获再分发权，不随编辑器发行。',
};

export const hungryLambVisualRouteVersion = '1.1.1';

export async function applyHungryLambInterface(project: Project, load: HungryLambAssetLoader) {
  await applyHungryLambTitle(project, load);
  await applyHungryLambDialogue(project, load);
  await applyHungryLambSaves(project, load);
  await applyHungryLambSettings(project, load);
  await applyHungryLambGallery(project, load);
  await applyHungryLambFlow(project, load);
  await applyHungryLambInterludes(project, load);
}

export const hungryLambPages = ['main', 'say', 'choice', 'save', 'preferences', 'history', 'messageBox', 'gallery', 'musicRoom', 'flowchart', 'staff'] as const;

export function hungryLambSelection(project: Project): ExtensionSelection {
  const available = new Set(shareablePages(project).map(page => page.slot));
  const pages = hungryLambPages.filter(slot => available.has(slot) && project.ui.components.some(part => part.page === slot && part.id.startsWith('hl_')));
  const present = new Set<string>(pages), missing = hungryLambPages.filter(slot => !present.has(slot));
  if (missing.length) throw new Error(`这不是新版饿殍界面样品，缺少页面：${missing.join('、')}。请先用本机导出重新生成到一个新目录。`);
  return { pages, blueprints: projectGraphs(project).filter(graph => graph.kind !== 'ui' && graph.id.startsWith('hl_chapter_')).map(graph => graph.id),
    flowStyles: shareableFlowStyles(project).filter(style => style.id.startsWith('hl_')).map(style => style.id) };
}
