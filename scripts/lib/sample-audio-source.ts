import { blueprintNodeDefaults, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { makeId, type Project } from '../../src/core/model';
import { ensureUiPageEvent, uiPageComponents } from '../../src/core/ui-logic';
import { insertUiObject } from '../../src/core/ui-objects';
import { addUiAudioSource } from '../../src/core/ui-audio-source';
import { projectGraphs } from '../../src/core/project-resources';

export function configureSampleBackgroundMusic(project: Project, pageId: string, assetId: string, fadeIn = .3) {
  if (!project.assets.some(asset => asset.id === assetId && asset.kind === 'audio')) throw new Error('样本音乐素材不存在。');
  const { graph, node: entry } = ensureUiPageEvent(project, pageId, '播放背景音乐', 'show');
  const first = graph.links.find(link => link.fromNodeId === entry.id && link.fromPinId === 'exec');
  let play = graph.nodes.find(node => node.id === first?.toNodeId && node.type === 'playMusic');
  if (!play) {
    play = blueprintNodeDefaults('playMusic'); play.x = entry.x + 300; play.y = entry.y;
    for (const link of graph.links) if (link.fromNodeId === entry.id && link.fromPinId === 'exec') { link.fromNodeId = play.id; link.fromPinId = 'exec_out'; }
    graph.nodes.push(play);
    graph.links.push({ id: makeId('link'), fromNodeId: entry.id, fromPinId: 'exec', toNodeId: play.id, toPinId: 'exec_in' });
  }
  Object.assign(play.properties, { assetId, loop: true, fade: fadeIn });
  synchronizeBlueprintSignatures(project);
  return play;
}

export function configureSamplePageAudio(project: Project, pageId: string, assetId: string, fadeIn = .3) {
  if (!project.assets.some(asset => asset.id === assetId && asset.kind === 'audio')) throw new Error('样本音乐素材不存在。');
  const parts = uiPageComponents(project, pageId);
  let source = parts.find(component => component.audioSource && component.name === '页面音乐');
  if (!source) {
    const owner = insertUiObject(project, pageId, undefined, { name: '页面音乐', x: 0, y: 0, width: 0, height: 0 });
    source = addUiAudioSource(project, pageId, owner.id); source.name = '页面音乐';
  }
  Object.assign(source.audioSource!, { assetId, mixer: 'music', loop: true, autoplay: false, fadeIn });
  const { graph, node: entry } = ensureUiPageEvent(project, pageId, '页面音乐', 'show');
  let play = graph.nodes.find(node => node.type === 'playAudio' && node.properties.componentId === source.id);
  if (!play) {
    play = blueprintNodeDefaults('playAudio'); play.properties.componentId = source.id; play.x = entry.x + 300; play.y = entry.y;
    for (const link of graph.links) if (link.fromNodeId === entry.id && link.fromPinId === 'exec') { link.fromNodeId = play.id; link.fromPinId = 'exec_out'; }
    graph.nodes.push(play);
    graph.links.push({ id: makeId('link'), fromNodeId: entry.id, fromPinId: 'exec', toNodeId: play.id, toPinId: 'exec_in' });
  }
  synchronizeBlueprintSignatures(project);
  return source;
}

export function samplePageAudio(project: Project, pageId = 'ui:main') {
  const source = uiPageComponents(project, pageId).find(component => component.audioSource)?.audioSource;
  const playback = projectGraphs(project).filter(graph => graph.uiPageId === pageId).flatMap(graph => graph.nodes).find(node => node.type === 'playMusic');
  return source ?? (playback ? { assetId: String(playback.properties.assetId ?? ''), fadeIn: Number(playback.properties.fade ?? 0), loop: Boolean(playback.properties.loop), volume: 1 } : undefined);
}
