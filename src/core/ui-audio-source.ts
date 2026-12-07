import { declaredUiComponents, type Project, type UiComponent } from './model';
import { audioSourceSchema } from './audio-source-schema';
import { addUiObjectComponent } from './ui-objects';
import { uiAncestors } from './ui-hierarchy';

export function addUiAudioSource(project: Project, pageId: string, rootId: string) {
  return addUiObjectComponent(project, pageId, rootId, 'panel', {
    name: '音频播放', text: '', audioSource: audioSourceSchema.parse({ version: 1 }),
    style: { background: '#00000000', borderWidth: 0 },
  });
}

export function audioSourceProblems(project: Project) {
  const components = declaredUiComponents(project), sources = components.filter(component => component.audioSource);
  const background = sources.filter(component => component.audioSource!.background);
  const problems: { component: UiComponent; message: string }[] = [];
  for (const component of sources) {
    const source = component.audioSource!;
    const page = project.ui.customPages.find(candidate => candidate.components.some(peer => peer.id === component.id));
    const peers = page?.components ?? components.filter(peer => peer.page === component.page);
    if (uiAncestors(peers, component.id).some(peer => peer.repeat)) problems.push({ component, message: '音频播放组件不能放在重复行中，请放在名单所属对象上。' });
    if (source.assetId && !project.assets.some(asset => asset.id === source.assetId && asset.kind === 'audio')) problems.push({ component, message: '音频播放组件的素材不存在或不是音频。' });
    if (source.background && (!page || page.id !== project.gameRuntime?.pageId)) problems.push({ component, message: '默认背景音乐源需要放在游戏常驻对象中。' });
    if (source.background && background.length > 1) problems.push({ component, message: '只能指定一个默认背景音乐源。其他音频组件仍可独立播放。' });
  }
  return problems;
}
