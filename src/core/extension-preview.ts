import { adoptedPage } from './extensions';
import { selfContainedPage, type ExtensionSource } from './extension-package';
import { scopedLogic } from './extension-pages';
import type { ExtensionManifest, ExtensionPageContent, ExtensionPageSlot, InstalledExtension } from './extension-state';
import { projectGraphs, withProjectGraphs } from './project-resources';
import { effectiveUiTheme, type Project } from './model';
import type { UiPreviewEvent } from './ui-logic-preview';

export interface ExtensionPreviewPage {
  id: string;
  name: string;
  slot: ExtensionPageSlot;
  content: ExtensionPageContent;
  adopted: boolean;
  schemeId?: string;
}

export function extensionSourcePreviewPages(source: ExtensionSource): ExtensionPreviewPage[] {
  return source.manifest.provides.flatMap(resource => resource.kind === 'page' ? [{ id: resource.id, name: resource.name, slot: resource.slot,
    content: selfContainedPage(source.project, resource.scheme, resource.slot), adopted: false, schemeId: resource.scheme }] : []);
}

export function extensionInstalledPreviewPages(project: Project, installed: InstalledExtension): ExtensionPreviewPage[] {
  const schemeId = project.ui.activeInstanceId ?? 'base';
  return installed.resources.flatMap(resource => {
    if (resource.kind !== 'page') return [];
    const adoption = project.extensions?.adoptions.find(item => item.packageId === installed.id && item.resourceId === resource.id && item.schemeId === schemeId);
    return [{ id: resource.id, name: resource.name, slot: resource.slot, content: adoption ? adoptedPage(project, resource, adoption) : resource.local ?? resource.baseline, adopted: !!adoption, schemeId }];
  });
}

export function extensionPreviewProject(project: Project, page: ExtensionPreviewPage): Project {
  const { slot, content } = page, pageId = `ui:${slot}`;
  const graphs = projectGraphs(project).filter(graph => graph.uiPageId !== pageId);
  const logic = content.logic && scopedLogic(content.logic, 'base');
  const theme = effectiveUiTheme({ ...project.ui, activeInstanceId: page.schemeId === 'base' ? undefined : page.schemeId });
  const pageInterfaces = { ...project.ui.pageInterfaces };
  if (content.pageInterface) pageInterfaces[pageId] = content.pageInterface; else delete pageInterfaces[pageId];
  return withProjectGraphs({ ...project, ui: { ...theme, activeInstanceId: undefined, instances: undefined,
    components: [...project.ui.components.filter(component => component.page !== slot), ...content.components],
    pages: { ...theme.pages, [slot]: content.settings },
    disabledPages: project.ui.disabledPages?.filter(item => item !== slot),
    pageInterfaces,
    pageVariables: { ...project.ui.pageVariables, [pageId]: logic?.variables ?? [] },
    animations: [...(project.ui.animations ?? []).filter(animation => animation.pageId !== pageId), ...(logic?.animations ?? [])],
    prefabInstances: [...(project.ui.prefabInstances ?? []).filter(instance => instance.pageId !== pageId), ...(content.prefabInstances ?? []).map(instance => ({ ...instance, uiInstanceId: 'base' }))],
  } }, [...graphs, ...(logic?.graphs ?? [])]);
}

export function extensionPreviewData(project: Project, page: ExtensionPreviewPage): { project: Project; events: UiPreviewEvent[] } {
  const components = page.content.components;
  const choices = page.slot === 'choice' || components.some(component => component.kind === 'choiceList' || component.repeat?.source === 'choices');
  const history = page.slot === 'history' || components.some(component => component.kind === 'historyList' || component.repeat?.source === 'history');
  if (!choices && !history) return { project, events: [] };
  const occupied = new Set([
    ...project.nodes.flatMap(node => [node.id, ...(node.kind === 'passage' ? node.lines : node.kind === 'choice' ? node.choices : []).map(item => item.id)]),
    ...project.characters.map(character => character.id), ...project.scenes.map(scene => scene.id), ...project.chapters.map(chapter => chapter.id),
  ]);
  const sampleId = (name: string) => {
    const prefix = `extension_preview_${name}`;
    let id = prefix, suffix = 1;
    while (occupied.has(id)) id = `${prefix}_${suffix++}`;
    occupied.add(id);
    return id;
  };
  const chapters = [...project.chapters], scenes = [...project.scenes], nodes = [...project.nodes], characters = [...project.characters];
  let sceneId = scenes[0]?.id;
  if (!sceneId) {
    let chapterId = chapters[0]?.id;
    if (!chapterId) { chapterId = sampleId('chapter'); chapters.push({ id: chapterId, name: '界面预览示例', flowchart: { visible: false } }); }
    sceneId = sampleId('scene'); scenes.push({ id: sceneId, chapterId, name: '界面预览示例', flowchart: { visible: false } });
  }
  const events: UiPreviewEvent[] = [];
  if (choices) {
    const nodeId = sampleId('choices');
    nodes.push({ id: nodeId, kind: 'choice', sceneId, name: '界面选项示例', x: 0, y: 0, flowchart: { visible: false }, prompt: '',
      choices: ['一起继续前行', '先在这里休息', '询问前方的道路'].map((text, index) => ({ id: sampleId(`choice_${index + 1}`), text })) });
    events.push({ kind: 'choiceData', nodeId });
  }
  if (history) {
    const travelerId = sampleId('traveler'), companionId = sampleId('companion'), nodeId = sampleId('history');
    characters.push({ id: travelerId, name: '旅人', color: '#d7c8a3', expressions: [] }, { id: companionId, name: '同伴', color: '#aacbd8', expressions: [] });
    const lines: { speakerId?: string; text: string }[] = [
      { text: '风吹过山路，远处的灯火渐渐亮起。' },
      { speakerId: travelerId, text: '天色不早了，我们要继续往前走吗？' },
      { speakerId: companionId, text: '再走一段吧，前面应该就有歇脚的地方。' },
      { text: '两人沿着石阶向前，脚步声在暮色中回响。' },
      { speakerId: travelerId, text: '你看，路边有一块旧木牌。' },
      { speakerId: companionId, text: '上面写着：渡口往东，山村往西。' },
      { speakerId: travelerId, text: '去渡口也许能找到船；走山路，可以在村里打听消息。' },
      { text: '一阵风掀起衣角，木牌轻轻晃动。' },
      { speakerId: companionId, text: '无论走哪条路，我都会陪着你。' },
      { speakerId: travelerId, text: '那就先歇一会儿，再决定下一步。' },
      { text: '他们在路旁坐下，看着远处最后一缕霞光。' },
      { speakerId: companionId, text: '别着急，故事才刚刚开始。' },
    ];
    nodes.push({ id: nodeId, kind: 'passage', sceneId, name: '界面历史示例', x: 0, y: 0, flowchart: { visible: false },
      lines: lines.map((line, index) => ({ ...line, id: sampleId(`history_${index + 1}`), actions: [] })) });
    events.push({ kind: 'historyData', nodeId });
  }
  return { project: { ...project, chapters, scenes, nodes, characters }, events };
}

export function extensionMediaUrl(manifest: Pick<ExtensionManifest, 'id' | 'version'>, relative: string): string {
  return `studio-asset://extension-media/${encodeURIComponent(manifest.id)}/${encodeURIComponent(manifest.version)}/${encodeURIComponent(relative.replaceAll('\\', '/'))}`;
}
