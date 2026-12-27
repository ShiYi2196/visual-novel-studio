import type { Project, UiComponent, UiSkin } from '../core/model';
import { musicCollectionLayout, musicCollectionTracks, type MusicControl } from '../core/music-preview';
import { storyVoiceEntries, storyVoiceLogEntries } from '../core/story-menu';
import { collectionComponentAtSize } from '../core/ui-collection-layout';
import { collectionTextStyle } from '../core/ui-collection-text';
import { uiSubtreeIds } from '../core/ui-hierarchy';
import { managedCollectionMount } from '../core/ui-managed-collection-data';
import { managedListIndex, managedUiListProblems, type ManagedListSpec } from '../core/ui-managed-list';
import { managedListCellRect } from '../core/ui-managed-list-build';
import { defaultVoiceRemoveMessage, voiceCollectionLayout } from '../core/voice-preview';
import type { Frame } from './godot-ui-frame';
import { godotUiSkin, type GodotUiLayer, type projectGodotPage } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

export const audioCollections = {
  music: { name: '音乐鉴赏', page: 'musicRoom', kind: 'musicTrackList' },
  voiceCollection: { name: '语音收藏', page: 'voiceCollection', kind: 'voiceCollection' },
} as const;
export type AudioCollection = keyof typeof audioCollections;

export const musicControls: Record<MusicControl, string> = {
  musicPrevious: '上一首', musicPlayPause: '播放 / 暂停', musicNext: '下一首', musicStop: '停止', musicLoop: '循环', musicShuffle: '随机',
};

export function defaultAudioComponents(project: Project, section: AudioCollection): UiComponent[] {
  const { page, name, kind } = audioCollections[section];
  const style = { fontSize: Math.max(14, Math.min(26, Math.floor(project.width / 56))) };
  const item = (id: string, type: UiComponent['kind'], text: string, left: number, top: number, width: number, height: number,
    action?: UiComponent['action']): UiComponent => ({ id: 'studio_' + page + '_' + id, kind: type, page, text, action,
    x: left, y: top, width, height, style: { ...style, align: 'center', background: type === 'text' ? undefined : '#283133' } });
  const music = section === 'music';
  const top = music ? .25 : .15;
  const rows = Math.max(1, Math.min(8, Math.floor(project.height * (.87 - top) / (style.fontSize * 2.5))));
  const list = item('list', kind, '', .07, top, .86, .96 - top);
  list.list = { columns: 1, rows, gapY: 8 };
  const controls = music ? Object.entries(musicControls).map(([action, text], index) =>
    item(action, 'button', text, .07 + index * .145, .14, .135, .075, action as MusicControl)) : [];
  return [item('title', 'text', name, .07, .035, .24, .08), item('back', 'button', '返回', .8, .035, .13, .08, 'return'), ...controls, list];
}

export function projectMusicLists(project: Project, components: UiComponent[]) {
  const index = managedListIndex(project, components);
  const controls = new Map<string, 'previousPage' | 'nextPage' | 'musicStop'>();
  const lists = new Map<string, ManagedListSpec>();
  const owners = new Set<string>();
  let problem: string | undefined;
  for (const spec of index.specs.values()) {
    const { owner, list, enabled } = spec;
    if (list.kind !== 'music') continue;
    owners.add(owner);
    if (!enabled) continue;
    const host = components.find(item => item.id === owner)!;
    problem ??= managedUiListProblems(project, host, list, components)[0];
    lists.set(list.viewportId, spec);
    const { previousPage, nextPage, stop } = list.chrome;
    if (previousPage) controls.set(previousPage, 'previousPage');
    if (nextPage) controls.set(nextPage, 'nextPage');
    if (stop) controls.set(stop, 'musicStop');
  }
  const omitted = uiSubtreeIds(components, [...index.parts].flatMap(([id, part]) =>
    owners.has(part.owner) && (!index.specs.get(part.owner)?.enabled || part.row || part.role === 'template') ? [id] : []));
  const projected = components.filter(component => !omitted.has(component.id));
  return { controls, lists, components: projected, problem, managed: owners.size > 0 };
}

function audioEntries(project: Project, component: UiComponent, collect: GodotMediaRequest, authored?: ManagedListSpec) {
  if (authored) {
    const entries = authored.list.items.map(item => {
      const assetId = item.assetId!;
      collect(assetId, 'audio');
      return { id: item.id, assetId, caption: authored.labels[item.id], unlocked: item.unlocked };
    });
    return { entries, playback: authored.list.musicPlayback ?? 'once' };
  }
  if (component.kind === 'musicTrackList') {
    const managed = managedCollectionMount(project, component)?.builtin?.list;
    const items = new Map(managed?.items.map(item => [item.assetId, item]));
    const tracks = musicCollectionTracks(project, component).map(asset => {
      const item = items.get(asset.id);
      collect(asset.id, 'audio');
      return { id: asset.id, assetId: asset.id, caption: item?.label?.trim() || asset.name, unlocked: item?.unlocked };
    });
    return { entries: tracks, playback: managed ? managed.musicPlayback ?? 'once' : 'playlist' };
  }
  const list = component.list;
  const allowed = list?.assetIds && new Set(list.assetIds);
  const assets = new Map(project.assets.filter(asset => asset.kind === 'audio').map(asset => [asset.id, asset]));
  const voices = storyVoiceEntries(project);
  const known = new Set(voices.map(voice => voice.assetId));
  for (const id of allowed ?? []) {
    const asset = assets.get(id);
    if (asset && !known.has(id)) voices.push({ ...asset, assetId: id, text: asset.name, caption: asset.name, speakerId: '' });
  }
  const entries = [...voices, ...storyVoiceLogEntries(project)].filter(voice => !allowed || allowed.has(voice.assetId))
    .map(({ id, assetId, text, caption, speakerId }) => {
      collect(assetId, 'audio');
      return { id, assetId, speakerId, caption: list?.voiceCaptionMode === 'text' ? text : caption };
    });
  return { entries, favoritesOnly: !!list?.favoritesOnly, favoriteOrder: list?.voiceOrder === 'favorites',
    removeMessage: list?.voiceRemoveConfirm ? list.voiceRemoveMessage?.trim() || defaultVoiceRemoveMessage : undefined };
}

export function prepareAudioList(project: Project, original: UiComponent, frame: Frame, view: ReturnType<typeof projectGodotPage>, collect: GodotMediaRequest, spec?: ManagedListSpec) {
  const managed = spec?.list;
  const component = collectionComponentAtSize(project, managed ? { ...original, kind: 'musicTrackList', list: {
    columns: managed.columns, rows: managed.mode === 'pages' ? managed.rows : undefined,
    gapX: Math.min(managed.gapX, .8 / managed.columns) * frame.width,
    gapY: Math.min(managed.gapY, .8 / managed.rows) * frame.height,
    itemHeight: managedListCellRect(managed, 0).height * frame.height,
    navigationRect: { x: 0, y: 0, width: 1, height: 0 },
  } } : original, frame);
  const { id, kind, list = {}, style = {} } = component;
  const voice = kind === 'voiceCollection' ? voiceCollectionLayout(project, component) : undefined;
  const layout = voice ?? musicCollectionLayout(project, component);
  const { columns, rows, gapX, gapY, cellW: width, cellH: height } = layout;
  if (columns * rows > 2048 || (columns - 1) * (width + gapX) >= frame.width || rows && (rows - 1) * (height + gapY) >= layout.viewH) {
    throw new Error('条目超出列表，请检查行列数、间距和分页位置');
  }
  const skin = (value?: UiSkin) => value && { ...value, ...godotUiSkin(value, collect, {}) };
  const caption = collectionTextStyle(project, component, 'caption', { align: style.align ?? (voice ? 'left' : 'center') });
  const pageText = collectionTextStyle(project, component, 'navigation');
  for (const text of [caption, pageText]) if (text.fontAssetId) collect(text.fontAssetId, 'font');
  const navigation = { rect: layout.navigation, skin: skin(list.pageSkin), text: pageText, selectedColor: list.pageSelectedTextColor,
    bold: list.pageBold, gap: list.pageGap ?? 8, width: list.pageButtonWidth, height: list.pageButtonHeight,
    limit: 9, arrows: false, background: style.background };
  const collection = { kind, audio: true, columns, gapX, gapY, top: voice?.top ?? 0, viewHeight: layout.viewH, navigation,
    controlsHeight: voice?.controlsH, controlsWidth: voice?.controlsW, favorite: voice?.favorite, favoriteSkin: skin(list.voiceFavoriteSkin),
    captionRect: voice?.caption, singleLine: list.voiceSingleLine, caption: { ...style, ...caption }, skin: skin(component.skin),
    sounds: view.sounds(component), managed: managed ? true : undefined, pageLabel: managed?.chrome.pageLabel,
    ...audioEntries(project, component, collect, spec) };
  const pageSize = rows ? columns * rows : undefined;
  const row = { id, frame, width, height, layers: [] as GodotUiLayer[], growth: [] as string[], growing: undefined,
    startsAtEnd: false, gap: gapY, scrollbar: !rows, collection, buttonId: id + '/activate' };
  return { row, pageSize, slotPageCount: undefined, fixedAutoSlot: undefined };
}
