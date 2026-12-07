import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Crosshair, Plus, Trash2 } from 'lucide-react';
import { makeId, type Project, type UiComponent } from '../core/model';
import { managedChromeControls, managedChromeNames, managedListDescendants, managedListItemLabel, managedListSlots } from '../core/ui-managed-list';
import { editManagedUiList } from '../core/ui-managed-list-authoring';
import { updateUiPrefabInstance } from '../core/ui-prefab-update';
import { managedListSlotKinds, managedListSlotNames, type ManagedList, type ManagedListItem } from '../core/ui-managed-list-schema';
import type { Commit } from './editor';
import { Field, IconButton } from './components';
import { NumberInput } from './NumberInput';
import { UiReferenceSelect } from './UiReferenceSelect';
import { uiComponentTargetLabels } from '../core/ui-component-targets';
import './ui-managed-list.css';

export interface ManagedListFocus { pageId: string; projectId: string; hostId: string; componentId?: string; itemId?: string; sample?: 'unlocked' | 'locked' | 'empty'; page?: number }
export function focusManagedList(detail: ManagedListFocus) { window.dispatchEvent(new CustomEvent('vn-managed-list-focus', { detail })); }

function LongListSample({ list, names }: { list: ManagedList; names: string[] }) {
  const [offset, setOffset] = useState(0), count = 120, size = list.columns * list.rows, pages = Math.ceil(count / size), page = Math.min(offset, pages - 1);
  const first = list.mode === 'scroll' ? 0 : page * size, length = list.mode === 'scroll' ? count : Math.min(size, count - first);
  return <div className="ui-managed-list-sample" aria-label="长名单样例">
    <div className="ui-managed-list-tools"><small>120 项 · 仅预演</small>{list.mode === 'pages' && <><IconButton title="样例上一页" disabled={!page} onClick={() => setOffset(page - 1)}><ChevronLeft size={13}/></IconButton><small>{page + 1}/{pages}</small><IconButton title="样例下一页" disabled={page + 1 === pages} onClick={() => setOffset(page + 1)}><ChevronRight size={13}/></IconButton></>}</div>
    <div className="ui-managed-list-sample-grid" tabIndex={0} style={{ gridTemplateColumns: `repeat(${list.columns}, minmax(0, 1fr))`, columnGap: `${list.gapX * 100}%`, rowGap: `${Math.round(list.gapY * 90)}px` }}>{Array.from({ length }, (_, index) => { const position = first + index, name = names[position % Math.max(1, names.length)] ?? (list.kind === 'voice' ? '角色' : list.kind === 'gallery' ? '图片' : '曲目'); return <span key={position} title={`${position + 1} · ${name}`}>{position + 1} {name}</span>; })}</div>
  </div>;
}

export function UiManagedListCard({ project, pageId, host, peers, list, mountId, commit }: { project: Project; pageId: string; host: UiComponent; peers: UiComponent[]; list: ManagedList; mountId: string; commit: Commit }) {
  const [selected, setSelected] = useState<string>(), [source, setSource] = useState(''), [extra, setExtra] = useState(''), [problem, setProblem] = useState('');
  const [sampleMode, setSampleMode] = useState<ManagedListFocus['sample'] | 'long'>();
  const targetLabels = useMemo(() => new Map(uiComponentTargetLabels(peers, { showKind: false }).map(({ component, label }) => [component.id, label])), [peers]);
  const item = list.items.find(entry => entry.id === selected), template = managedListDescendants(peers, list.templateRootId);
  const voice = list.kind === 'voice', gallery = list.kind === 'gallery';
  const sources = voice ? [{ id: ':narrator', name: '旁白' }, ...project.characters] : project.assets.filter(asset => asset.kind === (gallery ? 'image' : 'audio'));
  const sourceId = (item: ManagedListItem) => item.narrator ? ':narrator' : item.characterId ?? item.assetId ?? item.variants?.[0];
  const available = sources.filter(entry => !voice || !list.items.some(item => sourceId(item) === entry.id));
  const imageAssets = project.assets.filter(asset => asset.kind === 'image'), audioAssets = project.assets.filter(asset => asset.kind === 'audio');
  const change = (label: string, work: Parameters<typeof editManagedUiList>[4]) => {
    try { const result = commit(label, draft => editManagedUiList(draft, pageId, host.id, mountId, work), { separate: true }); setProblem(result === false ? '列表已变化，请重新选择。' : ''); return result !== false; }
    catch (error) { setProblem(error instanceof Error ? error.message : String(error)); return false; }
  };
  const editItem = (label: string, work: (row: ManagedListItem) => void) => change(label, next => { const row = next.items.find(row => row.id === selected); if (!row) throw new Error('条目已移除。'); work(row); });
  const focus = (componentId?: string, itemId?: string, sample?: ManagedListFocus['sample']) => focusManagedList({ pageId, projectId: project.id, hostId: host.id, componentId, itemId, sample });
  const locate = () => {
    if (!item) return;
    if (item.row) { focus(item.row.rootId, item.id); return; }
    let rootId: string | undefined;
    if (change('为条目建立独立外观', (next, { localize }) => { localize(item.id); rootId = next.items.find(row => row.id === item.id)?.row?.rootId; })) requestAnimationFrame(() => focus(rootId, item.id));
  };
  const add = () => {
    if (!available.some(choice => choice.id === source)) return;
    const id = makeId('entry');
    if (change('添加列表条目', next => next.items.push({ id, ...(voice ? source === ':narrator' ? { narrator: true as const } : { characterId: source } : gallery ? { variants: [source] } : { assetId: source }) }))) { setSelected(id); setSource(''); }
  };
  const reorder = (delta: number) => change('调整列表顺序', next => { const index = next.items.findIndex(row => row.id === selected), to = index + delta; if (index < 0 || to < 0 || to >= next.items.length) return; next.items.splice(to, 0, next.items.splice(index, 1)[0]); });
  const select = (label: string, value: string | undefined, options: readonly { id: string; name?: string }[], write: (id: string) => void, empty = '未指定') => <Field label={label}><select aria-label={label} value={value ?? ''} onChange={event => write(event.currentTarget.value)}><option value="">{empty}</option>{value && !options.some(option => option.id === value) && <option value={value}>目标缺失 · {value}</option>}{options.map(option => <option key={option.id} value={option.id}>{option.name || option.id}</option>)}</select></Field>;
  const reference = (label: string, value: string | undefined, nodes: UiComponent[], write: (id: string) => void) => <Field label={label}><UiReferenceSelect label={label} value={value} options={nodes.map(node => ({ id: node.id, name: targetLabels.get(node.id) ?? node.id }))} empty="未指定" onChange={write} /></Field>;
  const index = item ? list.items.indexOf(item) : -1;
  const linked = project.ui.prefabInstances?.find(instance => instance.pageId === pageId && instance.rootId === list.templateRootId && instance.uiInstanceId === (host.page === 'custom' ? undefined : project.ui.activeInstanceId ?? 'base'));
  return <div className="ui-managed-list" data-managed-list-kind={list.kind}>
    {select(voice ? '添加角色' : gallery ? '添加图片' : '添加曲目', source, available, setSource, '选择…')}
    <div className="ui-managed-list-tools"><IconButton title="添加所选条目" disabled={!source} onClick={add}><Plus size={15}/></IconButton><small>{list.items.length} 项</small></div>
    <select aria-label="内容名单" size={Math.min(6, Math.max(2, list.items.length))} value={selected ?? ''} onChange={event => { setSelected(event.currentTarget.value); setExtra(''); focus(undefined, event.currentTarget.value); }}>
      {list.items.map(entry => <option key={entry.id} value={entry.id}>{managedListItemLabel(project, entry)}</option>)}
    </select>
    {item && <><div className="ui-managed-list-tools"><IconButton title="上移条目" disabled={index < 1} onClick={() => reorder(-1)}><ArrowUp size={14}/></IconButton><IconButton title="下移条目" disabled={index + 1 >= list.items.length} onClick={() => reorder(1)}><ArrowDown size={14}/></IconButton>{!list.legacyWidgetId && <IconButton title="定位并编辑本行外观" onClick={locate}><Crosshair size={14}/></IconButton>}<IconButton title="删除条目" onClick={() => { if (change('删除列表条目', next => { next.items = next.items.filter(row => row.id !== selected); })) setSelected(undefined); }}><Trash2 size={14}/></IconButton></div>
      <details><summary>条目设置</summary>
        {(!list.legacyWidgetId || gallery) && <Field label="显示名称"><input aria-label="条目显示名称" key={item.id + (item.label ?? '')} defaultValue={item.label ?? ''} placeholder={managedListItemLabel(project, item)} maxLength={200} onBlur={event => { const label = event.currentTarget.value.trim(); if (label !== (item.label ?? '')) editItem('修改显示名称', row => { row.label = label || undefined; }); }}/></Field>}
        {voice && select('关联角色', sourceId(item), sources.filter(entry => entry.id === sourceId(item) || available.some(choice => choice.id === entry.id)), id => { if (id) editItem('重新指定角色', row => { delete row.narrator; delete row.characterId; if (id === ':narrator') row.narrator = true; else row.characterId = id; }); })}
        {voice && select('试听配音', item.sampleAssetId, audioAssets, id => editItem('指定试听配音', row => { row.sampleAssetId = id || undefined; }))}
        {!voice && !gallery && select('曲目素材', item.assetId, audioAssets, id => { if (id) editItem('指定曲目', row => { row.assetId = id; }); })}
        {!voice && !list.legacyWidgetId && <label><input type="checkbox" checked={!!item.unlocked} onChange={event => { const enabled = event.currentTarget.checked; editItem('修改初始解锁', row => { row.unlocked = enabled || undefined; }); }}/>初始解锁</label>}
        {gallery && <>{select('缩略图', item.thumbnailAssetId, imageAssets, id => editItem('指定缩略图', row => { row.thumbnailAssetId = id || undefined; }), '沿用首张已解锁图')}
          <div className="ui-managed-list-variants">{item.variants?.map((id, at) => <div key={id}><span>{imageAssets.find(asset => asset.id === id)?.name || id}</span><IconButton title="上移差分" disabled={!at} onClick={() => editItem('调整差分顺序', row => { const variants = row.variants!; variants.splice(at - 1, 0, variants.splice(at, 1)[0]); })}><ArrowUp size={12}/></IconButton><IconButton title="删除差分" disabled={item.variants!.length < 2} onClick={() => editItem('删除差分', row => { row.variants = row.variants?.filter(variant => variant !== id); })}><Trash2 size={12}/></IconButton></div>)}</div>
          {select('追加差分', extra, imageAssets.filter(asset => !item.variants?.includes(asset.id)), id => { if (id) { editItem('追加图片差分', row => { (row.variants ??= []).push(id); }); setExtra(''); } })}</>}
      </details></>}
    {list.legacyWidgetId ? <button type="button" onClick={() => focus(list.legacyWidgetId)}>定位原外观控件</button> : <><details><summary>行预制体与接线</summary>
      <button type="button" onClick={() => focus(list.templateRootId)}>编辑行预制体</button>
      {linked && <button type="button" onClick={() => { try { commit('同步行预制体', draft => updateUiPrefabInstance(draft, linked.id), { separate: true }); setProblem(''); } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); } }}>同步行预制体 · {linked.baseline.name}</button>}
      {select('使用库中预制体', '', project.ui.prefabs?.filter(prefab => prefab.components.some(component => component.id === prefab.rootId && component.objectRoot)) ?? [], id => { const prefab = project.ui.prefabs?.find(candidate => candidate.id === id); if (prefab) change('使用行预制体', (_list, tools) => tools.usePrefab(prefab)); }, '选择来源…')}
      {managedListSlots(list.kind).map(slot => <div key={slot}>{reference(managedListSlotNames[slot], list.slots[slot], template.filter(node => node.kind === managedListSlotKinds[slot]), id => change('设置行模板目标', next => { if (id) next.slots[slot] = id; else delete next.slots[slot]; }))}</div>)}
      {gallery && <>{select('锁定占位图', list.lockedAssetId, imageAssets, id => change('设置锁定占位图', next => { next.lockedAssetId = id || undefined; }))}<button type="button" onClick={() => focus(list.chrome.viewerRoot)}>编辑大图查看器</button></>}
      <details><summary>页面控件</summary>{managedChromeControls(list.kind).map(key => <div key={key}>{reference(managedChromeNames[key], list.chrome[key], managedListDescendants(peers, host.id).filter(node => node.id !== host.id && node.kind === (key === 'viewerRoot' ? 'panel' : key === 'viewerImage' ? 'image' : key === 'pageLabel' ? 'text' : 'button')), id => change('设置列表控件目标', next => { if (id) next.chrome[key] = id; else delete next.chrome[key]; }))}</div>)}</details>
    </details>
    <details><summary>排列与预演</summary>
      {select('排列方式', list.mode, [{ id: 'pages', name: '分页' }, { id: 'scroll', name: '滚动' }], mode => { if (mode === 'pages' || mode === 'scroll') change('修改列表排列', next => { next.mode = mode; }); })}
      <div className="ui-managed-list-dimensions">{(['columns', 'rows', 'gapX', 'gapY'] as const).map((key, at) => <Field key={key} label={['列数','行数','横距 %','纵距 %'][at]}><NumberInput aria-label={key} min={at < 2 ? 1 : 0} max={at === 0 ? Math.min(10, Math.floor(60 / list.rows)) : at === 1 ? Math.min(12, Math.floor(60 / list.columns)) : 25} step={at < 2 ? 1 : .5} value={at < 2 ? list[key] : list[key] * 100} onChange={event => { const value = event.currentTarget.valueAsNumber; if ((at >= 2 || Number.isInteger(value)) && value !== (at < 2 ? list[key] : list[key] * 100)) change('修改列表间距与容量', next => { next[key] = at < 2 ? value : value / 100; }); }}/></Field>)}</div>
      {list.kind === 'music' && select('试听结束', list.musicPlayback ?? 'once', [{ id: 'once', name: '停止' }, { id: 'loop', name: '循环本曲' }], mode => { if (mode) change('设置试听结束行为', next => { next.musicPlayback = mode === 'loop' ? 'loop' : 'once'; }); })}
      <div className="ui-managed-list-tools">{(['unlocked', 'locked', 'empty','long'] as const).map((sample, at) => <button type="button" aria-pressed={sampleMode === sample} key={sample} onClick={() => { setSampleMode(sample); focus(undefined, undefined, sample === 'long' ? 'unlocked' : sample); }}>{['已解锁','锁定','空名单','长名单'][at]}</button>)}</div>
      {sampleMode === 'long' && <LongListSample list={list} names={list.items.slice(0,120).map(entry => managedListItemLabel(project, entry))}/>}
    </details></>}
    {problem && <small role="alert">{problem}</small>}
  </div>;
}
