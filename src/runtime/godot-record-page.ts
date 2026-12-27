import type { Diagnostic, GameListKey, Project, VariableValue } from '../core/model';
import { resolveGallerySource } from '../core/ui-menu-content';
import { gameListEntry } from '../core/game-data';
import { resolveUiComponentStates } from '../core/ui-component-state';
import { uiAncestors, uiSubtreeIds } from '../core/ui-hierarchy';
import { uiRepeatPageSize } from '../core/ui-repeat';
import { uiPageControllerProjection } from '../core/ui-logic';
import { uiPageInputValues } from '../core/ui-page-interface';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import { uiPageTheme } from '../core/ui-page-settings';
import { prepareGodotPanel, type GodotPanelEvents } from './godot-panel';
import { prepareRecordList } from './godot-record-list';
import { audioCollections, defaultAudioComponents, musicControls, prepareAudioList, projectMusicLists, type AudioCollection } from './godot-audio-collection';
import { compiledButtonUses } from './godot-ui-click-plan';
import type { prepareGodotTitle } from './godot-title';
import type { godotConfirmations } from './godot-ui-confirmation';
import { repeatRowProjection, prepareRepeatRow } from './godot-ui-repeat';
import { godotPanelBackground, projectGodotPage, type GodotUiAction } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

export function prepareGodotRecordPage(project: Project, source: GameListKey | AudioCollection, values: Readonly<Record<string, VariableValue>>,
  requireMedia: GodotMediaRequest, warnings: Diagnostic[], mode?: 'save' | 'load', uiEvents?: GodotPanelEvents) {
  if (source === 'choices') return;
  const audio = source === 'music' || source === 'voiceCollection';
  const list = audio ? audioCollections[source] : gameListEntry(source);
  const role = list.page ?? 'history';
  const pageId = presentedUiPageId(project, 'ui:' + role);
  const page = uiPage(project, pageId);
  const assigned = project.ui.systemPageDefaults?.[role];
  if (!page || page.disabled || page.openProblem || assigned && assigned !== pageId) return;
  const original = uiPageControllerProjection(project, pageId);
  const omitted = mode && uiSubtreeIds(original.components, original.components.filter(item => item.saveMode && item.saveMode !== mode).map(item => item.id));
  let components = omitted ? original.components.filter(item => !omitted.has(item.id)) : original.components;
  const kind = audio ? audioCollections[source].kind : source === 'history' ? 'historyList' : source === 'galleryEntries' ? 'galleryGrid' : 'saveSlots';
  const music = source === 'music' ? projectMusicLists(project, components) : undefined;
  if (music) components = music.components;
  const systemLayout = page.template && uiPageTheme(project, pageId).pages?.[page.kind]?.layout !== 'custom';
  const nativeAudio = audio && !music?.managed && systemLayout && !components.some(item => item.kind === kind && !item.objectRoot);
  if (nativeAudio) components = defaultAudioComponents(project, source);
  const states = resolveUiComponentStates(components);
  const repeats = components.filter(item => item.repeat?.source === source);
  const controls = components.filter(item => (item.kind === kind && !item.objectRoot) || music?.lists.has(item.id));
  const candidates = !controls.length || repeats.some(item => states.get(item.id)?.paintable) ? repeats : controls;
  if (!audio && !candidates.length && !original.problems.length && systemLayout && !original.components.length) return;
  const rows = candidates.filter(item => states.get(item.id)?.paintable);
  const row = rows[0] ?? candidates[0];
  const included = new Set(components.map(item => item.id));
  const problems = omitted ? original.problems.filter(issue => !omitted.has(issue.ownerId)) : original.problems;
  const projection = { ...original, components, problems };
  const split = row?.repeat ? repeatRowProjection(projection, row) : undefined;
  for (const part of split?.parts ?? []) included.delete(part.id);
  const events = nativeAudio ? undefined : uiEvents;
  const problem = problems[0];
  const target = components.find(item => item.id === problem?.ownerId) ?? row;
  const prepare = (collect: GodotMediaRequest) => {
    if (problem) throw new Error(problem.message);
    if (music?.problem) throw new Error(music.problem);
    if (!row) throw new Error('缺少对应列表控件或重复行模板');
    if (rows.length !== 1) throw new Error('请保留一个可见的列表控件或重复行模板');
    if (uiAncestors(components, row.id).some(item => item.repeat)) throw new Error('列表不能放在重复行内');
    const inputs = nativeAudio ? undefined : uiPageInputValues(project, pageId, {}, true);
    const view = projectGodotPage(project, pageId, 'records', collect, warnings, values, events, split?.page ?? projection,
      { forceLayout: true, recordControls: music?.controls, inputs });
    if (nativeAudio && original.components.length) {
      const skipped = original.components.find(component => component.audioSource);
      view.warn(skipped, skipped ? '所在页面使用系统布局，音源不会播放，额外控件不会显示，请切换为自定义布局'
        : '使用系统布局，额外控件不会显示，请切换为自定义布局');
    }
    const area = view.rows.find(item => item.component.id === (split ? row.parentId : row.id));
    const position = area && view.placement(area);
    if (!area || !position || area.state === 'disabled' || !area.geometry?.width || !area.geometry.height || area.geometry.clippedOut) {
      throw new Error('列表显示区域已隐藏、停用或超出页面');
    }
    const bindings = view.visualBindings(area.component);
    const unsupported = Object.keys(bindings).filter(key => key !== 'enabled');
    if (!split && unsupported.length) view.warn(row, '的动态属性 ' + unsupported.join('、') + ' 暂按设计值显示');
    const options = row.list;
    const prepared = split ? {
      row: { ...prepareRepeatRow(project, pageId, row, components, split.parts, view, collect), collection: undefined },
      pageSize: uiRepeatPageSize(row), slotPageCount: mode ? options?.pageCount : undefined, fixedAutoSlot: undefined,
    } : audio ? prepareAudioList(project, area.component, position.frame, view, collect, music?.lists.get(row.id))
      : prepareRecordList(project, area.component, position.frame, view, collect, mode);
    const index = view.rows.findIndex(item => item.component.id === row.id);
    const actions = new Set<GodotUiAction>(['return', 'close', 'previousPage', 'nextPage']);
    if (mode) {
      actions.add('save');
      actions.add('load');
    }
    if (source === 'galleryEntries' || audio) {
      actions.add('gallery');
      actions.add('music');
      actions.add('voiceCollection');
    }
    if (source === 'music') for (const action of Object.keys(musicControls) as (keyof typeof musicControls)[]) actions.add(action);
    const before = view.layers(view.rows.slice(0, index), actions);
    const after = view.layers(view.rows.slice(index + 1), actions);
    const buttons = [...before, ...after].flatMap(layer => layer.button ? [layer.button] : []);
    for (const button of buttons) {
      if (button.action === 'close') button.action = 'return';
      if (button.action === 'unsupported') button.disabled = true;
    }
    if (!split && !buttons.some(button => !button.disabled && (compiledButtonUses(button, 'return') || compiledButtonUses(button, 'close')))) {
      view.warn(row, '所在页面缺少可用的返回按钮，播放器将提供安全返回');
    }
    if (source === 'galleryEntries' && options?.lockedAssetId) collect(options.lockedAssetId, 'image');
    const background = nativeAudio ? { background: view.theme.background, backgroundId: undefined, backgroundOpacity: 1 }
      : godotPanelBackground(project, pageId, role, collect);
    return { source, mode, ...view.fields(), onShow: nativeAudio ? undefined : view.onShow(), inputs, width: project.width, height: project.height, ...background,
      layout: view.layout, list: { ...position, id: area.component.id, style: { opacity: area.component.style?.opacity ?? 1 },
        bindings: bindings.enabled ? { enabled: bindings.enabled } : undefined },
      ...prepared, before, after, limit: row.repeat?.limit,
      startsAtEnd: prepared.row.startsAtEnd, scrollbar: prepared.row.scrollbar,
      ...(source === 'galleryEntries' ? { lockedAssetId: options?.lockedAssetId, galleryFit: options?.galleryFit,
        galleryShowControls: options?.galleryShowControls, galleryEndAction: options?.galleryEndAction } : {}) };
  };
  try {
    const build = () => prepareGodotPanel(requireMedia, events, prepare);
    return events && included.size !== original.components.length ? events.forLayout(pageId, included, build) : build();
  } catch (error) {
    const owner = target ? '控件「' + (target.name || target.id) + '」' : '';
    if (warnings.length < 100) warnings.push({ code: 'preview.godot.records', severity: 'warning',
      message: '页面「' + page.name + '」' + owner + '无法使用自定义' + list.name + '，' + (error instanceof Error ? error.message : String(error))
        + (audio ? '，已停用对应入口。' : '，将使用默认界面。'),
      ui: { page: page.kind, componentId: target?.id, ...(!page.template ? { customPageId: pageId } : {}) } });
  }
}

type CollectionSection = 'gallery' | AudioCollection;
type RecordPage = ReturnType<typeof prepareGodotRecordPage>;

function collectionPages(project: Project, values: Readonly<Record<string, VariableValue>>, requireMedia: GodotMediaRequest,
  warnings: Diagnostic[], title: ReturnType<typeof prepareGodotTitle> | undefined, galleryAvailable: boolean, events?: GodotPanelEvents) {
  const pages: Record<CollectionSection, RecordPage> = { gallery: undefined, music: undefined, voiceCollection: undefined };
  const visited = new Set<CollectionSection>();
  const sections = Object.keys(pages) as CollectionSection[];
  const pending: CollectionSection[] = galleryAvailable ? ['gallery'] : [];
  const owners: { pageId: string; layers: NonNullable<RecordPage>['before'] }[] = [];
  if (title) owners.push({ pageId: presentedUiPageId(project, 'ui:main'), layers: title.items });
  function follow(layers: NonNullable<RecordPage>['before']) {
    for (const section of sections) {
      if (!visited.has(section) && layers.some(item => !item.button?.disabled && compiledButtonUses(item.button, section))) pending.push(section);
    }
  }
  if (title) follow(title.items);
  while (pending.length) {
    const section = pending.shift()!;
    if (visited.has(section)) continue;
    visited.add(section);
    if (section === 'gallery' && !galleryAvailable) {
      if (!title) continue;
      const { groups } = resolveGallerySource(project);
      if (!groups) continue;
      title.gallery = groups;
      galleryAvailable = true;
    }
    const source = section === 'gallery' ? 'galleryEntries' : section;
    const page = prepareGodotRecordPage(project, source, values, requireMedia, warnings, undefined, events);
    pages[section] = page;
    if (!page) continue;
    const layers = [...page.before, ...page.after];
    owners.push({ pageId: page.pageId, layers });
    follow(layers);
  }
  for (const { pageId, layers } of owners) {
    const page = uiPage(project, pageId);
    if (!page) continue;
    for (const layer of layers) {
      const button = layer.button;
      if (!button || button.disabled) continue;
      const missing = sections.find(section => !(section === 'gallery' ? galleryAvailable : pages[section]) && compiledButtonUses(button, section));
      if (!missing) continue;
      button.disabled = true;
      button.action = 'unsupported';
      if (title && layers === title.items) Object.assign(layer, { action: 'unsupported', disabled: true });
      const label = missing === 'gallery' ? '图片画廊' : audioCollections[missing].name;
      if (warnings.length < 100) warnings.push({ code: 'preview.godot.records', severity: 'warning',
        message: '页面「' + page.name + '」无法打开' + label + '，请检查该页面是否已启用并包含可用列表。',
        ui: { page: page.kind, componentId: layer.id, ...(!page.template ? { customPageId: pageId } : {}) } });
    }
  }
  return pages;
}

export function prepareGodotRecordPages(project: Project, values: Readonly<Record<string, VariableValue>>, requireMedia: GodotMediaRequest,
  warnings: Diagnostic[], galleryAvailable: boolean, title?: ReturnType<typeof prepareGodotTitle>, prompt?: ReturnType<typeof godotConfirmations>['restartPrompt'],
  events?: GodotPanelEvents) {
  const history = prepareGodotRecordPage(project, 'history', values, requireMedia, warnings, undefined, events);
  const start = warnings.length;
  const save = prepareGodotRecordPage(project, 'saveSlots', values, requireMedia, warnings, 'save', events);
  const saveWarnings = warnings.slice(start);
  const loadWarnings: Diagnostic[] = [];
  const load = prepareGodotRecordPage(project, 'saveSlots', values, requireMedia, loadWarnings, 'load', events);
  for (const warning of loadWarnings) {
    if (warnings.length >= 100) break;
    if (!saveWarnings.some(other => other.message === warning.message && other.ui?.componentId === warning.ui?.componentId)) warnings.push(warning);
  }
  const collections = collectionPages(project, values, requireMedia, warnings, title, galleryAvailable, events);
  if (!history && !save && !load && !Object.values(collections).some(Boolean)) return;
  const voice = collections.voiceCollection;
  const list = voice?.row.collection;
  let voiceConfirmation: ReturnType<NonNullable<typeof prompt>> | undefined;
  if (voice && list && 'removeMessage' in list && list.removeMessage && prompt) {
    try { voiceConfirmation = prompt(); }
    catch {
      if (warnings.length < 100) warnings.push({ code: 'preview.godot.records', severity: 'warning',
        message: '语音收藏的确认页面不可用，取消收藏操作已停用。', ui: { page: 'voiceCollection', componentId: voice.list.id } });
    }
  }
  return { history, save, load, ...collections, voiceConfirmation };
}
