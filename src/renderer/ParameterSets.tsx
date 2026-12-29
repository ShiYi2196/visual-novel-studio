import { useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { ArrowLeft, ExternalLink, Eye, EyeOff, FolderCog, MessageSquare, Monitor, Plus, Search, SlidersHorizontal, Trash2, Volume2, X } from 'lucide-react';
import type { Project, Variable } from '../core/model';
import { convertPlayerSettingsToGameRuntime, gameRuntimeBuiltinFields, unboundPlayerPreferences } from '../core/game-runtime';
import { addParameter, addParameterSet, builtinParameterSets, changeParameterSetDefaults, copyParameter, copyParameterSet, gameParametersId, moveParameter, parameterAssignment, parameterDisplayValue, parameterKindNames, parameterNameProblem, parameterValueText, parameterSetDefaults, parameterSetFor, parameterSets, parameterTypeName, pasteParameter, type ParameterKind, removeParameterSet, renameParameterSet, storyParametersId, type ParameterClipboard } from '../core/parameter-sets';
import { changeParameterKind, removeParameter, renameParameter, type ParameterUsage, type ParameterUsageEntry } from '../core/parameter-usages';
import { sceneTriggerProtection } from '../core/scene-world';
import { completionScore } from '../core/text-completion';
import { formatNumber, playerPreferenceKeys, playerPreferences, preferenceInfo, type PlayerPreference } from '../core/preferences';
import { PreferenceDetails, setPreferenceMenuVisible } from './PreferenceDetails';
import { GameRuntimeNavigation } from './game-runtime-navigation';
import { Empty, IconButton, ToolbarMenu } from './components';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { lazyWorkspace } from './lazy-workspace';
import type { ResourceSelection } from './Inspector';
import { ParameterDetails } from './ParameterDetails';
import { ParameterContextMenu, type ParameterMenuAction } from './ParameterContextMenu';
import { ParameterChangeDialog, type ParameterChange } from './ParameterChangeDialog';
import { ParameterNameInput } from './ParameterNameInput';
import { ParameterRenameDialog } from './ParameterRenameDialog';
import { ParameterSetCreateDialog } from './ParameterSetCreateDialog';
import { ParameterBehaviorFields } from './ParameterBehaviorFields';
import { dragProjectParameter } from './ParameterReferenceField';
import './parameter-sets.css';

type Target = { kind: 'set' | 'variable'; id: string };
type SceneTarget = { projectId: string; sceneId: string; objectId?: string; prefabId?: string };
const SceneWorldDialog = lazyWorkspace('场景布置', () => import('./SceneWorldDialog').then(module => module.SceneWorldDialog), 'overlay', props => props.close());
const noVariables: Variable[] = [];
const preferenceGroups = [
  { name: '对话与播放', Icon: MessageSquare, keys: gameRuntimeBuiltinFields.dialogueSettings },
  { name: '音量', Icon: Volume2, keys: [...gameRuntimeBuiltinFields.audioSettings, ...gameRuntimeBuiltinFields.characterVolume] },
  { name: '窗口', Icon: Monitor, keys: gameRuntimeBuiltinFields.windowSettings },
];
const preferenceOrder = preferenceGroups.flatMap(group => group.keys);
let sharedClipboard: ParameterClipboard | undefined;

export function ParameterSets({ project, commit, assetUrl, resource, select, openUi, onActiveSelection, initialSetId, locate: locateExternal }: { initialSetId?: string; project: Project; commit: Commit; assetUrl: AssetUrl; resource?: ResourceSelection; select: (resource: ResourceSelection) => void; openUi?: (id: string, pageId?: string) => void; onActiveSelection?: (selection?: { setId: string; variableId?: string }) => void; locate?: (usage: ParameterUsage) => void }) {
  const workspace = useRef<HTMLDivElement>(null);
  const openGameRuntime = useContext(GameRuntimeNavigation);
  const search = useRef<HTMLInputElement>(null);
  const contextOrigin = useRef<HTMLElement | undefined>(undefined);
  const deleteFocusTarget = useRef<{ kind: 'variable' | 'preference'; id: string } | undefined>(undefined);
  const deleteFocusPending = useRef(false);
  const lastResourceKey = useRef<string | undefined>(undefined);
  const internalResourceKey = useRef<string | undefined>(undefined);
  const { sets, setsById, bySet, byId } = useMemo(() => {
    const sets = parameterSets(project), setsById = new Map(sets.map(set => [set.id, set]));
    const bySet = new Map<string, Variable[]>(), byId = new Map<string, Variable>();
    for (const variable of project.variables) {
      if (variable.source) continue;
      const id = variable.parameterSetId && setsById.has(variable.parameterSetId) ? variable.parameterSetId : storyParametersId;
      const members = bySet.get(id);
      if (members) members.push(variable); else bySet.set(id, [variable]);
      byId.set(variable.id, variable);
    }
    return { sets, setsById, bySet, byId };
  }, [project.parameterSets, project.variables]);
  const [setId, setSetId] = useState<string | undefined>(initialSetId);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const [selectedPreference, setSelectedPreference] = useState<PlayerPreference>();
  const [focusedSetId, setFocusedSetId] = useState<string>();
  const [clipboard, setClipboard] = useState(sharedClipboard);
  const [context, setContext] = useState<{ x: number; y: number; target?: Target; move?: boolean }>();
  const [renaming, setRenaming] = useState<{ target: Target; name: string }>();
  const [changing, setChanging] = useState<ParameterChange>();
  const [sceneTarget, setSceneTarget] = useState<SceneTarget>();
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');
  const [nameError, setNameError] = useState('');
  const locate = ({ key, label, location }: ParameterUsageEntry) => {
    if (location.kind === 'sceneObject') {
      const owner = project.scenes.find(scene => scene.id === location.sceneId);
      if (!owner?.objects?.some(object => object.id === location.objectId)) return setNotice('场景对象已移除。');
      setSceneTarget({ projectId: project.id, sceneId: owner.id, objectId: location.objectId });
    } else if (location.kind === 'scenePrefab') {
      if (!project.scenePrefabs?.some(prefab => prefab.id === location.prefabId)) return setNotice('场景预制体已移除。');
      const owner = project.scenes.find(scene => scene.objects?.some(object => object.prefabId === location.prefabId)) ?? project.scenes[0];
      if (!owner) return setNotice('请先创建一个场景，再打开预制体。');
      setSceneTarget({ projectId: project.id, sceneId: owner.id, prefabId: location.prefabId });
    } else locateExternal?.({ key, label, location });
  };
  const remember = (value?: ParameterClipboard) => { sharedClipboard = value; setClipboard(value); };
  const closeContext = useCallback(() => {
    setContext(undefined);
    const origin = contextOrigin.current;
    if (origin?.isConnected) origin.focus({ preventScroll: true }); else workspace.current?.focus({ preventScroll: true });
  }, []);
  const attempt = (action: () => void) => { try { action(); } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); } };
  const clearSearch = () => { setQuery(''); search.current?.focus(); };

  useEffect(() => {
    const key = `${project.id}|${resource ? `${resource.kind}:${resource.id}` : ''}`;
    if (lastResourceKey.current === key) return;
    const previous = lastResourceKey.current;
    lastResourceKey.current = key;
    const internal = internalResourceKey.current === key;
    internalResourceKey.current = undefined;
    if (previous !== undefined && !internal) setQuery('');
    const variable = resource?.kind === 'variable' ? project.variables.find(variable => variable.id === resource.id) : undefined;
    if (variable) { setSetId(parameterSetFor(project, variable).id); setSelectedId(variable.id); setSelectedPreference(undefined); }
  }, [project.id, resource?.kind, resource?.id]);
  const set = setId ? setsById.get(setId) : undefined, selected = selectedId ? byId.get(selectedId) : undefined;
  const filter = query.trim();
  const matches = (name: string) => !filter || completionScore(name, filter) > 0;
  const preferenceKeys = useMemo(() => unboundPlayerPreferences(project, preferenceOrder), [project.gameRuntime, project.ui.customPages]);
  const preferenceDetails = useMemo(() => new Map(preferenceKeys.map(key => [key, preferenceInfo(project, key)])), [preferenceKeys, project.playerDefaults, project.playerPreferenceSettings]);
  const matchingPreferences = useMemo(() => preferenceKeys.filter(key => {
    const name = preferenceDetails.get(key)!.name;
    return !filter || completionScore(name, filter) > 0 || (name !== playerPreferences[key].name && completionScore(playerPreferences[key].name, filter) > 0);
  }), [filter, preferenceKeys, preferenceDetails]);
  const managedPreferences = set?.id === gameParametersId ? playerPreferenceKeys.filter(key => !preferenceDetails.has(key)) : [];
  const memberMatches = useMemo(() => {
    if (!filter) return bySet;
    const filtered = new Map<string, Variable[]>();
    for (const [id, members] of bySet) if (!setId || setId === id) {
      const visible = members.filter(variable => completionScore(variable.name, filter) > 0);
      if (visible.length) filtered.set(id, visible);
    }
    return filtered;
  }, [bySet, filter, setId]);
  const variables = set ? memberMatches.get(set.id) ?? noVariables : noVariables;
  const preferences = set?.id === gameParametersId ? matchingPreferences : [];
  const visibleSets = !set ? sets.filter(item => matches(item.name) || memberMatches.has(item.id) || item.id === gameParametersId && matchingPreferences.length > 0) : [];
  const selectedIsVisible = !!set && !!selected && variables.some(variable => variable.id === selected.id);
  const selectedPreferenceIsVisible = !!selectedPreference && preferences.includes(selectedPreference);
  const shownPreference = set?.id === gameParametersId
    ? selectedPreferenceIsVisible ? selectedPreference : !selectedIsVisible ? preferences[0] : undefined
    : undefined;
  const displayedVariable = set && !shownPreference
    ? selectedIsVisible ? selected : variables[0]
    : undefined;
  const selectedVariableId = displayedVariable?.id;
  const visibleItemKey = `${shownPreference ?? ''}|${selectedVariableId ?? ''}`;
  const visibleSetKey = visibleSets.map(item => item.id).join('\0');
  useEffect(() => {
    if (!set) {
      if (!visibleSets.some(item => item.id === focusedSetId)) setFocusedSetId(visibleSets[0]?.id);
      return;
    }
    if (shownPreference) { setSelectedId(undefined); setSelectedPreference(shownPreference); }
    else if (displayedVariable) { setSelectedId(displayedVariable.id); setSelectedPreference(undefined); }
    else { setSelectedId(undefined); setSelectedPreference(undefined); }
  }, [set?.id, visibleItemKey, visibleSetKey]);
  useEffect(() => { onActiveSelection?.(set ? { setId: set.id, variableId: selectedVariableId } : undefined); }, [set?.id, selectedVariableId, onActiveSelection]);
  useEffect(() => () => onActiveSelection?.(undefined), [onActiveSelection]);
  const setVariables = set ? bySet.get(set.id) ?? noVariables : noVariables;
  const hasVariables = !!setVariables.length;
  useEffect(() => {
    if (set?.id === gameParametersId && selectedVariableId) {
      workspace.current?.querySelector<HTMLElement>('.parameter-table [data-parameter-id].selected')?.scrollIntoView({ block: 'nearest' });
    }
  }, [set?.id, selectedVariableId]);
  const edit = (change: (variable: Variable) => void) => {
    const id = displayedVariable?.id;
    if (id) commit('编辑参数 ' + id, draft => { const variable = draft.variables.find(variable => variable.id === id); if (variable) change(variable); });
  };
  const chooseVariable = (id: string) => {
    setSelectedPreference(undefined); setSelectedId(id);
    const key = `${project.id}|variable:${id}`;
    if (resource?.kind !== 'variable' || resource.id !== id) internalResourceKey.current = key;
    select({ kind: 'variable', id });
  };
  const choosePreference = (key: PlayerPreference) => { setSelectedId(undefined); setSelectedPreference(key); };
  const openSet = (id: string) => {
    const target = setsById.get(id);
    const nameMatches = target ? matches(target.name) : false;
    const member = memberMatches.get(id)?.[0];
    const preference = id === gameParametersId ? matchingPreferences[0] : undefined;
    setSetId(id);
    if (!target) { setQuery(''); setSelectedId(undefined); setSelectedPreference(undefined); return; }
    if (nameMatches) {
      setQuery('');
      const firstPreference = id === gameParametersId ? preferenceKeys[0] : undefined;
      setSelectedId(firstPreference ? undefined : bySet.get(id)?.[0]?.id);
      setSelectedPreference(firstPreference);
    } else if (preference) { setSelectedPreference(preference); setSelectedId(undefined); }
    else { setSelectedPreference(undefined); setSelectedId(member?.id); }
  };
  const clearQueryIfRenamedOut = (target: Target, name: string) => {
    const oldName = target.kind === 'set'
      ? setsById.get(target.id)?.name
      : byId.get(target.id)?.name;
    if (query && oldName && matches(oldName) && !matches(name)) setQuery('');
  };
  const clearQueryIfPreferenceRenamedOut = (preference: PlayerPreference, name: string) => {
    const oldName = preferenceDetails.get(preference)!.name;
    if (query && matches(oldName) && !matches(name)) setQuery('');
  };
  const restoreDeletedFocus = useCallback(() => {
    if (!deleteFocusPending.current) return false;
    deleteFocusPending.current = false;
    const target = deleteFocusTarget.current;
    deleteFocusTarget.current = undefined;
    const rows = [...(workspace.current?.querySelectorAll<HTMLElement>('[data-parameter-id], [data-builtin-preference]') ?? [])];
    const row = target && rows.find(element => element.dataset.parameterId === target.id || element.dataset.builtinPreference === target.id);
    (row ?? workspace.current?.querySelector<HTMLElement>('.parameter-add-kinds button') ?? workspace.current)?.focus({ preventScroll: true });
    return true;
  }, []);
  // Built-in settings are rows of the game settings set, shown before its custom parameters.
  const preferenceText = (key: PlayerPreference) => { const info = preferenceDetails.get(key)!; return typeof info.initial === 'number' ? formatNumber(info.initial, info) : parameterValueText(info.initial); };
  const add = (type: ParameterKind) => attempt(() => { if (!set) return; let id = ''; commit('添加参数', draft => { id = addParameter(draft, set.id, type); }); setQuery(''); chooseVariable(id); });
  const newSet = () => setCreating(true);
  const convertSettings = () => attempt(() => {
    if (commit('将游戏设置转为普通参数', draft => { convertPlayerSettingsToGameRuntime(draft); }, { separate: true }) === false) return;
    setSelectedPreference(undefined);
    setQuery('');
    setNotice('游戏设置已转为普通参数，可用 Ctrl+Z 撤销。');
  });
  const copy = (target: Target, cut = false) => attempt(() => {
    remember(target.kind === 'set' ? copyParameterSet(project, target.id) : copyParameter(project, target.id, cut));
    setNotice(cut ? '已剪切参数，进入目标参数集后粘贴。' : target.kind === 'set' && target.id === gameParametersId && preferenceKeys.length ? '已复制自定义参数；内置设置保留在原分组。' : '已复制，可在参数集内或列表空白处粘贴。');
  });
  const paste = (value = clipboard) => attempt(() => {
    if (!value) return;
    let result: { setId: string; variableId?: string } | undefined;
    if (commit(value.kind === 'variable' && value.cut ? '移动参数' : '粘贴参数', draft => { result = pasteParameter(draft, value, set?.id); }) === false) return;
    setSetId(result!.setId); setQuery(''); setSelectedPreference(undefined); setSelectedId(result!.variableId);
    if (result!.variableId) select({ kind: 'variable', id: result!.variableId });
    if (value.kind === 'variable' && value.cut) remember(undefined);
    setNotice(value.kind === 'variable' && value.cut ? '参数已移动，原有引用、保存和恢复配置已保留。' : '副本已创建，可用 Ctrl+Z 撤销。');
  });
  const duplicate = (target: Target) => attempt(() => paste(target.kind === 'set' ? copyParameterSet(project, target.id) : copyParameter(project, target.id)));
  const rename = (target: Target) => {
    const item = target.kind === 'set' ? setsById.get(target.id) : byId.get(target.id);
    if (item) { setNameError(''); setRenaming({ target, name: item.name }); }
  };
  const submitName = () => {
    if (!renaming) return;
    const name = renaming.name.trim(), target = renaming.target;
    const problem = parameterNameProblem(project, name, target.id, target.kind);
    if (problem) { setNameError(problem); return; }
    try {
      commit(target.kind === 'set' ? '重命名参数集' : '重命名参数', draft => {
        if (target.kind === 'variable') renameParameter(draft, target.id, name);
        else renameParameterSet(draft, target.id, name);
      }, { separate: true });
      clearQueryIfRenamedOut(target, name);
    } catch (failure) { setNameError(failure instanceof Error ? failure.message : String(failure)); return; }
    setRenaming(undefined);
  };
  const remove = (target: Target) => attempt(() => {
    if (target.kind === 'variable') { setChanging({ id: target.id }); return; }
    commit('移除参数集分组', draft => removeParameterSet(draft, target.id));
    if (setId === target.id) setSetId(storyParametersId);
    setFocusedSetId(undefined); setNotice('分组已移除，参数已移至故事状态；引用、保存和恢复配置已保留。');
  });
  const move = (id: string, destination: string) => attempt(() => {
    if (commit('移动参数', draft => moveParameter(draft, id, destination)) === false) return;
    setSetId(destination); setQuery(''); chooseVariable(id);
  });
  const copyReference = (id: string) => {
    const variable = byId.get(id);
    if (variable) void navigator.clipboard.writeText(parameterAssignment(project, variable)).then(() => setNotice('已复制文本引用。'), () => setNotice('无法写入系统剪贴板。'));
  };
  const canPaste = !!clipboard && (clipboard.kind === 'set' || !!set && (!clipboard.cut || clipboard.projectId === project.id && byId.has(clipboard.variable.id)));
  const visibleFocusedSetId = visibleSets.some(item => item.id === focusedSetId) ? focusedSetId : undefined;
  const keyboardTarget: Target | undefined = set ? selectedVariableId ? { kind: 'variable', id: selectedVariableId } : undefined : visibleFocusedSetId ? { kind: 'set', id: visibleFocusedSetId } : undefined;
  const showContext = (event: MouseEvent) => {
    if ((event.target as Element).closest('input, textarea, select, [contenteditable=true]')) return;
    event.preventDefault(); event.stopPropagation();
    const element = (event.target as Element).closest<HTMLElement>('[data-parameter-id], [data-parameter-set-id], [data-builtin-preference]');
    contextOrigin.current = element ?? workspace.current ?? undefined;
    const target: Target | undefined = element?.dataset.parameterId ? { kind: 'variable', id: element.dataset.parameterId } : element?.dataset.parameterSetId ? { kind: 'set', id: element.dataset.parameterSetId } : undefined;
    if (target?.kind === 'variable') chooseVariable(target.id);
    else if (target) setFocusedSetId(target.id);
    setContext({ x: event.clientX, y: event.clientY, target });
  };
  const shortcuts = (event: KeyboardEvent) => {
    const source = event.target as Element;
    const row = source.closest<HTMLElement>('[data-parameter-id], [data-parameter-set-id], [data-builtin-preference]');
    if (event.nativeEvent.isComposing || context || renaming || changing || creating || source.closest('input, textarea, select, [contenteditable=true]') || source !== workspace.current && !row) return;
    const control = event.ctrlKey || event.metaKey;
    let handled = true;
    if (row && !control && !event.altKey && !event.shiftKey && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      const rows = [...(row.closest('.parameter-table, .parameter-set-cards')?.querySelectorAll<HTMLElement>('[data-parameter-id], [data-parameter-set-id], [data-builtin-preference]') ?? [])];
      const index = rows.indexOf(row);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : event.key === 'ArrowUp' ? Math.max(0, index - 1) : Math.min(rows.length - 1, index + 1);
      rows[next]?.focus();
    } else if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
      const element = row ?? workspace.current;
      const bounds = element?.getBoundingClientRect();
      contextOrigin.current = element ?? undefined;
      setContext({ x: bounds?.x ?? 20, y: bounds?.bottom ?? 50, target: row?.dataset.builtinPreference ? undefined : keyboardTarget });
    } else if (event.key === 'F2' && keyboardTarget) rename(keyboardTarget);
    else if (event.key === 'Delete' && keyboardTarget) { if (keyboardTarget.kind === 'variable' || !builtinParameterSets.some(set => set.id === keyboardTarget.id)) remove(keyboardTarget); }
    else if (control && event.key.toLowerCase() === 'c' && keyboardTarget) copy(keyboardTarget);
    else if (control && event.key.toLowerCase() === 'x' && keyboardTarget?.kind === 'variable') copy(keyboardTarget, true);
    else if (control && event.key.toLowerCase() === 'v' && canPaste) paste();
    else if (control && event.key.toLowerCase() === 'd' && keyboardTarget) duplicate(keyboardTarget);
    else handled = false;
    if (handled) { event.preventDefault(); event.stopPropagation(); }
  };
  const menuActions = (): ParameterMenuAction[] => {
    const target = context?.target;
    const variable = target?.kind === 'variable' ? byId.get(target.id) : undefined;
    if (context?.move && variable) {
      const currentId = parameterSetFor(project, variable).id;
      const boundToTrigger = !!sceneTriggerProtection(project, variable.id);
      return sets.map(destination => ({
        label: destination.name, disabled: currentId === destination.id || boundToTrigger && destination.kind !== 'story',
        run: () => move(variable.id, destination.id),
      }));
    }
    const actions: ParameterMenuAction[] = [];
    if (target) {
      // A game value needs only one parameter, so it can be moved but not copied.
      const gameValue = !!variable?.source;
      if (target.kind === 'set') actions.push({ label: '打开参数集', run: () => openSet(target.id) });
      actions.push({ label: '重命名', shortcut: 'F2', run: () => rename(target) }, { label: '创建副本', shortcut: 'Ctrl+D', disabled: gameValue, run: () => duplicate(target) });
      if (target.kind === 'variable') actions.push({ label: '剪切', shortcut: 'Ctrl+X', separator: true, run: () => copy(target, true) });
      actions.push({ label: '复制', shortcut: 'Ctrl+C', separator: target.kind === 'set', disabled: gameValue, run: () => copy(target) });
    } else if (set) {
      for (const type of ['number', 'boolean', 'string', 'image', 'audio', 'video'] as const) actions.push({ label: '新建' + parameterKindNames[type] + '参数', separator: type === 'image', run: () => add(type) });
    } else actions.push({ label: '新建参数集', run: () => newSet() });
    actions.push({ label: '粘贴', shortcut: 'Ctrl+V', disabled: !canPaste, run: () => paste() });
    if (target?.kind === 'variable') {
      actions.push({ label: '移至参数集…', separator: true, run: () => setContext({ ...context!, move: true }) });
      actions.push({ label: '复制文本引用', run: () => copyReference(target.id) });
    }
    if (target) actions.push({ label: target.kind === 'set' ? '移除分组（保留参数）' : '删除参数', shortcut: 'Delete', separator: true, danger: true, disabled: target.kind === 'set' && builtinParameterSets.some(set => set.id === target.id), run: () => remove(target) });
    return actions;
  };
  return <div className="parameter-sets-workspace" ref={workspace} tabIndex={-1} onKeyDown={shortcuts} inert={!!renaming || !!changing || creating}>
    <div className="workspace-toolbar">{set && <button className="small-button" onClick={() => setSetId(undefined)}><ArrowLeft size={14} />参数集</button>}<SlidersHorizontal size={15} /><strong>{set?.name ?? '参数集'}</strong>
      <div className="search library-search"><Search size={14} aria-hidden="true" /><input ref={search} aria-label="搜索参数集或参数" value={query} placeholder={set ? '搜索参数…' : '搜索参数集或参数…'} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); clearSearch(); } }} />{query && <IconButton title="清除搜索" onClick={clearSearch}><X size={13} /></IconButton>}</div><div className="spacer" />
      {!set ? <button className="primary small-button" onClick={newSet}><Plus size={14} />新建参数集</button> : <div className="segmented parameter-add-kinds">{(['number', 'boolean', 'string'] as const).map(type => <button key={type} onClick={() => add(type)}><Plus size={12} />{parameterKindNames[type]}</button>)}<ToolbarMenu label="素材">{(['image', 'audio', 'video'] as const).map(type => <button key={type} type="button" onClick={() => add(type)}><Plus size={12} />{parameterKindNames[type]}</button>)}</ToolbarMenu></div>}
    </div>
    {!set ? <div className="parameter-set-cards" onContextMenu={showContext}>{visibleSets.map(set => {
      const memberSearch = filter && !matches(set.name);
      const values = (memberSearch ? memberMatches : bySet).get(set.id) ?? noVariables;
      const settings = set.id === gameParametersId ? memberSearch ? matchingPreferences : preferenceKeys : [];
      const count = values.length + settings.length;
      const defaults = parameterSetDefaults(set);
      const samples = [
        ...settings.slice(0, memberSearch ? 4 : 2).map(key => ({ key: `setting:${key}`, name: preferenceDetails.get(key)!.name, value: preferenceText(key) })),
        ...values.slice(0, 4).map(variable => ({ key: `variable:${variable.id}`, name: variable.name, value: parameterDisplayValue(project, variable) })),
      ].slice(0, 4);
      return <button className="parameter-set-card" data-parameter-set-id={set.id} data-selected={visibleFocusedSetId === set.id || undefined} key={set.id} onFocus={() => setFocusedSetId(set.id)} onClick={() => openSet(set.id)}><header><FolderCog size={20} /><strong>{set.name}</strong><small>{count} {memberSearch ? '项匹配' : '个参数'}</small></header><p>{set.description || '剧情、蓝图与界面共用的变量分组'}</p>{samples.length > 0 && <div className="parameter-card-values">{samples.map(value => <span key={value.key} title={`${value.name}：${value.value}`}><small>{value.name}</small><b>{value.value}</b></span>)}</div>}<footer>新参数：{defaults.persistent ? '保存在本机' : '随存档保存'} · {defaults.resetWithSettings ? '参与' : '不参与'}恢复初始设置</footer></button>;
    })}{!visibleSets.length && filter && <Empty title="没有匹配的参数集或参数"><button type="button" className="small-button" onClick={clearSearch}>清除搜索</button></Empty>}</div> : <div className={`parameter-set-body ${hasVariables || preferences.length ? '' : 'parameter-set-body-single'}`}>
      <div className="parameter-set-main" onContextMenu={showContext}>
        <section key={set.id} className="parameter-set-config" aria-label="参数集配置">
          <label className="parameter-inline-field"><span>参数集名称</span><ParameterNameInput label="参数集名称" value={set.name} problem={name => parameterNameProblem(project, name, set.id, 'set')} onCommit={name => { commit('重命名参数集', draft => renameParameterSet(draft, set.id, name), { separate: true }); clearQueryIfRenamedOut({ kind: 'set', id: set.id }, name); }} /></label>
          <details className="parameter-set-defaults"><summary>新参数默认配置<span>{parameterSetDefaults(set).persistent ? '保存在本机' : '随存档保存'}</span></summary>
            <ParameterBehaviorFields value={parameterSetDefaults(set)} onChange={defaults => attempt(() => commit('新参数默认配置', draft => changeParameterSetDefaults(draft, set.id, defaults), { separate: true }))} labelPrefix="新参数默认" compact />
            <p className="parameter-help">仅用于在此分组新建的参数，已有参数及移入参数保持各自配置。</p>
          </details>
          {set.id === gameParametersId && !project.gameRuntime && <div><button type="button" className="small-button" title="创建游戏运行时常驻对象，并在游戏首次启动时接续已有玩家设置。" onClick={convertSettings}>将游戏设置转为普通参数</button></div>}
          {managedPreferences.length > 0 && openGameRuntime && <div>
            <button type="button" className="text-button" onClick={() => openGameRuntime()}
              title={managedPreferences.map(key => preferenceInfo(project, key).name).join('、')}>
              <ExternalLink size={13} />查看常驻组件管理的 {managedPreferences.length} 项设置
            </button>
          </div>}
        </section>
        {variables.length + preferences.length > 0 ? <div className="parameter-table">
          {preferences.length > 0 && <div className="preference-table-header">
            <span>内置设置</span><span>初始值</span><span title="是否显示在玩家的默认设置菜单中">菜单显示</span>
          </div>}
          {preferenceGroups.map(({ name, Icon, keys }) => {
            const rows = keys.filter(key => preferences.includes(key));
            if (!rows.length) return null;
            return <section key={name} className="preference-group" aria-label={name}>
              <h3><Icon size={14} aria-hidden="true" />{name}</h3>
              {rows.map(key => {
                const info = preferenceDetails.get(key)!;
                const value = preferenceText(key);
                const selected = shownPreference === key;
                const VisibilityIcon = info.visible ? Eye : EyeOff;
                return <div key={key} className="parameter-builtin-row" onFocus={() => choosePreference(key)}>
                  <button type="button" data-builtin-preference={key} aria-pressed={selected}
                    className={selected ? 'selected' : ''} onClick={() => choosePreference(key)}>
                    <span title={info.name}>{info.name}{!info.visible && <span className="visually-hidden">不在菜单显示</span>}</span>
                    <span title={value}>{value}</span>
                  </button>
                  <button type="button" className="preference-visibility" aria-label={'在默认菜单显示' + info.name}
                    aria-pressed={info.visible} title={(info.visible ? '从默认设置菜单隐藏' : '在默认设置菜单显示') + '“' + info.name + '”'}
                    onClick={() => setPreferenceMenuVisible(commit, key, !info.visible)}>
                    <VisibilityIcon size={15} aria-hidden="true" />
                  </button>
                </div>;
              })}
            </section>;
          })}
          {variables.length > 0 && <header><span>{preferences.length ? '自定义参数' : '参数名称'}</span><span>类型</span><span>初始值</span><span>保存方式</span></header>}
          {variables.map(variable => {
            const value = parameterDisplayValue(project, variable);
            return <button key={variable.id} data-parameter-id={variable.id} draggable onDragStart={event => dragProjectParameter(event, project, variable)} aria-pressed={displayedVariable?.id === variable.id} className={`${displayedVariable?.id === variable.id ? 'selected' : ''} ${clipboard?.kind === 'variable' && clipboard.cut && clipboard.variable.id === variable.id ? 'is-cut' : ''}`} onFocus={() => chooseVariable(variable.id)} onClick={() => chooseVariable(variable.id)}><span title={variable.name}>{variable.name}</span><small>{parameterTypeName(variable)}</small><span title={value}>{value}</span><small>{variable.source ? '游戏提供 · 只读' : variable.persistent ? '保存在本机' : '随存档保存'}</small></button>;
          })}
        </div> : <Empty title={filter ? '没有匹配的参数' : managedPreferences.length ? '内置设置由常驻组件管理' : '这个参数集还没有参数'}>{filter ? <button type="button" className="small-button" onClick={clearSearch}>清除搜索</button> : <><p>添加数值、开关、文字或素材参数。当前台词等只读值可在属性来源和蓝图的“游戏数据”中直接选择。</p><button type="button" className="small-button" onClick={() => add('number')}>添加第一个数值参数</button></>}</Empty>}
        {!builtinParameterSets.some(item => item.id === set.id) && <button className="small-button danger-text" onClick={() => remove({ kind: 'set', id: set.id })}><Trash2 size={13} />移除分组并将参数移至故事状态</button>}
      </div>
      {shownPreference ? <PreferenceDetails key={shownPreference} project={project} preference={shownPreference} commit={commit} onNameChange={name => clearQueryIfPreferenceRenamedOut(shownPreference, name)} /> : displayedVariable ? <ParameterDetails key={displayedVariable.id} project={project} variable={displayedVariable} edit={edit} commit={commit} onRename={name => { commit('重命名参数', draft => renameParameter(draft, displayedVariable.id, name), { separate: true }); clearQueryIfRenamedOut({ kind: 'variable', id: displayedVariable.id }, name); }} move={next => move(displayedVariable.id, next)} remove={() => setChanging({ id: displayedVariable.id })} changeKind={kind => setChanging({ id: displayedVariable.id, kind })} openUi={openUi} locate={locate} copyReference={() => copyReference(displayedVariable.id)} /> : (hasVariables || preferences.length > 0) && <aside className="parameter-detail parameter-detail-empty"><SlidersHorizontal size={28} /><h2>选择一个参数</h2><p>参数的初始值、保存方式和引用位置会显示在这里。</p></aside>}
    </div>}
    <div className="parameter-status" role="status">{notice || (shownPreference ? '↑ ↓ 切换设置 · 点击眼睛切换默认菜单显示 · Ctrl+Z 撤销 · Ctrl+S 保存' : '右键打开操作菜单 · F2 重命名 · Ctrl+D 创建副本 · Ctrl+Z 撤销')}</div>
    {context && <ParameterContextMenu key={`${context.x}:${context.y}:${!!context.move}`} x={context.x} y={context.y} actions={menuActions()} close={closeContext} />}
    {renaming && <ParameterRenameDialog title={'重命名' + (renaming.target.kind === 'set' ? '参数集' : '参数')} name={renaming.name} error={nameError} setName={name => { setRenaming({ ...renaming, name }); setNameError(''); }} close={() => setRenaming(undefined)} submit={submitName} />}
    {creating && <ParameterSetCreateDialog project={project} close={() => setCreating(false)} create={(name, defaults) => {
      let id = ''; commit('新建参数集', draft => { id = addParameterSet(draft, name, 'story', defaults); }, { separate: true });
      setCreating(false); openSet(id); setNotice('参数集已创建，可用 Ctrl+Z 撤销。');
    }} />}
    {changing && <ParameterChangeDialog project={project} change={changing} close={() => setChanging(undefined)} locate={locate} restoreFocus={restoreDeletedFocus} apply={replacement => {
      const index = variables.findIndex(variable => variable.id === changing.id);
      const nextVariable = variables[index + 1] ?? variables[index - 1];
      const nextPreference = !nextVariable ? preferences.at(-1) : undefined;
      const accepted = commit(changing.kind ? '更改参数类型' : replacement ? '替换引用并删除参数' : '删除参数', draft => {
        if (changing.kind) changeParameterKind(draft, changing.id, changing.kind);
        else removeParameter(draft, changing.id, replacement);
      }, { separate: true });
      if (accepted === false) throw new Error('当前无法修改参数，请稍后重试。');
      if (!changing.kind) {
        setSelectedId(nextVariable?.id);
        setSelectedPreference(nextVariable ? undefined : nextPreference);
        deleteFocusTarget.current = nextVariable ? { kind: 'variable', id: nextVariable.id } : nextPreference ? { kind: 'preference', id: nextPreference } : undefined;
        deleteFocusPending.current = true;
      }
      setChanging(undefined); setNotice('修改已应用，可用 Ctrl+Z 撤销。');
    }} />}
    {sceneTarget?.projectId === project.id && <SceneWorldDialog
      key={[project.id, sceneTarget.sceneId, sceneTarget.objectId, sceneTarget.prefabId].join('/')}
      project={project} sceneId={sceneTarget.sceneId} initialObjectId={sceneTarget.objectId} initialPrefabId={sceneTarget.prefabId}
      assetUrl={assetUrl} commit={commit} busy={false} close={() => setSceneTarget(undefined)} />}
  </div>;
}

