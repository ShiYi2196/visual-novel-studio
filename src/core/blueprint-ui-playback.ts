import { AuthoringIndexCache } from './authoring-index';
import { interactionBlueprintProject } from './blueprint-interaction';
import type { BlueprintGraph, BlueprintNode, BlueprintValue, Project, UiAnimationClip, UiComponent } from './model';
import { uiAnimationMatchesGraph, uiPageAnimations } from './ui-animation-clips';
import { uiOffersDisplayState } from './ui-author-state';
import { uiComponentTargetLabels } from './ui-component-targets';
import type { UiEventObject } from './ui-event-objects';
import { uiPageComponents } from './ui-logic';
import { uiPages } from './ui-pages';
import { uiPlaybackRowProblem } from './ui-player-capabilities';
import { uiOperations } from './ui-properties';

export type PlaybackKind = 'video' | 'spine' | 'audio' | 'preset';
interface PlaybackAction {
  id: string;
  type: Extract<typeof uiOperations[number], { requires: PlaybackKind }>['id'] | 'playUiAnimation' | 'stopUiAnimationPlayback';
  name: string;
  shortName: string;
  properties: Record<string, BlueprintValue>;
}
type PlaybackScope = Pick<BlueprintGraph, 'uiPageId' | 'uiInstanceId'>;

export function uiPlaybackMemberKind(component: UiComponent) {
  if (component.audioSource) return 'audio';
  if (component.kind === 'video' || component.kind === 'spine') return component.kind;
}

export function uiPlaybackNodeKind(type: BlueprintNode['type']): PlaybackKind | undefined {
  if (type === 'eventVideo') return 'video';
  if (type === 'eventSpine') return 'spine';
  if (type === 'playUiAnimationPreset') return 'preset';
  const operation = uiOperations.find(item => item.id === type);
  if (operation && 'requires' in operation && (operation.requires === 'video' || operation.requires === 'spine' || operation.requires === 'audio')) return operation.requires;
}

function schemeAvailable(project: Project, instanceId?: string) {
  return !instanceId || instanceId === 'base' || project.ui.instances?.some(instance => instance.id === instanceId);
}

export function uiPlaybackTargets(project: Project, scope: PlaybackScope, kind: PlaybackKind) {
  const scoped = interactionBlueprintProject(project, scope);
  const available = schemeAvailable(project, scope.uiInstanceId);
  const index = scope.uiPageId ? undefined : new AuthoringIndexCache().ui(scoped);
  const persistent = project.gameRuntime?.pageId;
  const pages: { id: string; name: string }[] = scope.uiPageId ? [{ id: scope.uiPageId, name: '' }] : uiPages(scoped);
  if (kind === 'audio' && scope.uiPageId && persistent && persistent !== scope.uiPageId) pages.push({ id: persistent, name: '常驻画布' });
  return pages.flatMap(page => {
    if (page.id.startsWith('ui:') && !available) return [];
    const peers = index ? index.byPage.get(page.id) : uiPageComponents(scoped, page.id);
    if (!peers?.length) return [];
    const accepts = kind === 'preset' ? uiOffersDisplayState(scoped, peers) : (component: UiComponent) => uiPlaybackMemberKind(component) === kind;
    if (!peers.some(accepts)) return [];
    return uiComponentTargetLabels(peers, { scopeLabel: () => page.name, showKind: kind === 'preset' })
      .filter(({ component }) => accepts(component))
      .map(({ component, label }) => ({ component, label, pageId: page.id, problem: kind === 'preset' ? undefined : uiPlaybackRowProblem(scoped, peers, component) }));
  });
}

export function uiPlaybackClips(project: Project, scope: PlaybackScope) {
  const pages = new Set(uiPages(project).map(page => page.id));
  if (scope.uiPageId) {
    if (!pages.has(scope.uiPageId)) return [];
    if (scope.uiPageId.startsWith('ui:') && !schemeAvailable(project, scope.uiInstanceId)) return [];
    return uiPageAnimations(interactionBlueprintProject(project, scope), scope.uiPageId);
  }
  return (project.ui.animations ?? []).filter(clip => pages.has(clip.pageId) && uiAnimationMatchesGraph(clip, scope) && schemeAvailable(project, clip.uiInstanceId));
}

export function uiObjectAnimations(clips: readonly UiAnimationClip[], { object, members }: UiEventObject) {
  const targets = new Set([object.id, ...members.map(member => member.id)]);
  return clips.filter(clip => clip.tracks.some(track => targets.has(track.componentId)));
}

function selectedClip(project: Project, scope: PlaybackScope, selectedId?: string) {
  const clips = uiPlaybackClips(project, scope);
  if (clips.length < 2) return clips[0];
  if (!scope.uiPageId || !selectedId) return;
  const peers = uiPageComponents(interactionBlueprintProject(project, scope), scope.uiPageId);
  const selected = peers.find(peer => peer.id === selectedId);
  if (!selected) return;
  const object = selected.objectId ? peers.find(peer => peer.id === selected.objectId) : selected;
  if (!object) return;
  if (selected.objectId) {
    const direct = clips.filter(clip => clip.tracks.some(track => track.componentId === selected.id));
    if (direct.length === 1) return direct[0];
  }
  const related = uiObjectAnimations(clips, { object, members: peers.filter(peer => peer.objectId === object.id) });
  if (related.length === 1) return related[0];
}

export function uiPlaybackAnimation(project: Project, component: UiComponent, preferred?: BlueprintValue) {
  const animations = project.assets.find(asset => asset.kind === 'spine' && asset.id === component.assetId)?.spine?.animations;
  return animations?.find(item => item.name === preferred)?.name
    ?? animations?.find(item => item.name === component.spine?.animation)?.name ?? animations?.[0]?.name ?? '';
}

function playSpineDefaults(project: Project, component: UiComponent) {
  return { animation: uiPlaybackAnimation(project, component), loop: component.spine?.loop ?? true };
}

export function initializeUiPlaybackNode(project: Project, scope: PlaybackScope, node: BlueprintNode, selectedId?: string) {
  if (node.type === 'playUiAnimation' || node.type === 'stopUiAnimationPlayback') {
    const clip = selectedClip(project, scope, selectedId);
    if (clip) node.properties.animationId = clip.id;
    return;
  }
  const kind = uiPlaybackNodeKind(node.type);
  if (!kind) return;
  if (node.type === 'eventVideo' || node.type === 'eventSpine') node.properties.uiInstanceId = scope.uiInstanceId ?? '';
  const targets = uiPlaybackTargets(project, scope, kind).filter(item => !scope.uiPageId || item.pageId === scope.uiPageId);
  if (kind === 'preset') {
    const objects = targets.filter(({ component }) => !component.objectId);
    const target = targets.find(({ component }) => component.id === selectedId) ?? (!selectedId && objects.length === 1 ? objects[0] : undefined);
    if (target) node.properties.componentId = target.component.id;
    return;
  }
  let preferred = selectedId ? targets.filter(({ component }) => component.id === selectedId || component.objectId === selectedId) : [];
  if (!preferred.length && selectedId && scope.uiPageId && targets.length > 1) {
    const peers = uiPageComponents(interactionBlueprintProject(project, scope), scope.uiPageId);
    const owner = peers.find(item => item.id === selectedId)?.objectId;
    if (owner) preferred = targets.filter(({ component }) => component.objectId === owner);
  }
  const candidates = (preferred.length ? preferred : targets).filter(item => !item.problem);
  if (candidates.length !== 1) return;
  const { component } = candidates[0];
  node.properties.componentId = component.id;
  if (node.type === 'playSpine') Object.assign(node.properties, playSpineDefaults(project, component));
}

export function uiPlaybackActions(project: Project, component: UiComponent) {
  const actions: PlaybackAction[] = [];
  function add(type: PlaybackAction['type'], name: string, shortName: string, properties: Record<string, BlueprintValue>, id: string = type) {
    actions.push({ id, type, name, shortName, properties });
  }
  const kind = uiPlaybackMemberKind(component);
  if (kind === 'video' || kind === 'audio') {
    const media = kind === 'video' ? '视频' : '音频';
    const play = kind === 'video' ? 'playUiVideo' : 'playAudio';
    const pause = kind === 'video' ? 'pauseUiVideo' : 'pauseAudio';
    add(play, '播放' + media, '播放', { restart: false });
    add(play, '从头播放' + media, '从头播放', { restart: true }, play + ':restart');
    add(pause, '暂停' + media, '暂停', { paused: true });
    add(pause, '继续' + media, '继续', { paused: false }, pause + ':resume');
    add(kind === 'video' ? 'stopUiVideo' : 'stopAudio', '停止' + media, '停止', {});
  } else if (kind === 'spine') {
    add('playSpine', '播放骨骼动画', '播放', playSpineDefaults(project, component));
    add('pauseSpine', '暂停骨骼动画', '暂停', { paused: true });
    add('pauseSpine', '继续骨骼动画', '继续', { paused: false }, 'pauseSpine:resume');
    add('setSpineSpeed', '设置骨骼播放速度', '调速', { speed: 1 });
  }
  return actions;
}

export function uiAnimationActions(animationId: string): PlaybackAction[] {
  return [
    { id: 'forward', type: 'playUiAnimation', name: '正放界面动画', shortName: '正放', properties: { animationId, playMode: 'forward' } },
    { id: 'reverse', type: 'playUiAnimation', name: '倒放界面动画', shortName: '倒放', properties: { animationId, playMode: 'reverse' } },
    { id: 'pingpong', type: 'playUiAnimation', name: '往返播放界面动画', shortName: '往返', properties: { animationId, playMode: 'pingpong' } },
    { id: 'stop', type: 'stopUiAnimationPlayback', name: '停止界面动画', shortName: '停止', properties: { animationId, finish: false } },
  ];
}
