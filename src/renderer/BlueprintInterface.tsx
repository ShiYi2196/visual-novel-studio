import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2 } from 'lucide-react';
import { makeId, maxBlueprintInputs, maxBlueprintOutputs, type BlueprintGraph, type BlueprintPin, type Project, type BlueprintValue } from '../core/model';
import { blueprintUsages, type BlueprintUsage } from '../core/blueprint-usages';
import { inspectBlueprintInterfaceChange, supportsBlueprintParameterPromotion, type BlueprintInterfaceChange } from '../core/blueprint-interface';
import { blueprintOutputCoverage, blueprintOutputWriters, type BlueprintOutputEndpoint } from '../core/blueprint-output-route';
import { blueprintOutputRepair, type BlueprintOutputRepair } from '../core/blueprint-promote-output';
import { blueprintTypeNames, defaultBlueprintValue, type BlueprintDataType, type BlueprintNodeType } from '../core/blueprint';
import { BLUEPRINT_MEMBER_MIME, blueprintMemberAccess, type BlueprintMemberReference } from '../core/blueprint-member-access';
import { BlueprintParameterValue } from './BlueprintCallFields';
import { BlueprintValueInput } from './BlueprintValueInput';
import { BlueprintMemberActions, BlueprintMemberButton, BlueprintMemberList, BlueprintMemberName, blueprintMemberNameProblem, restoreBlueprintMemberFocus, useBlueprintMemberFocus } from './BlueprintMembers';
import { BlueprintMemberTypePicker } from './BlueprintMemberTypePicker';
import { blueprintMemberTypes } from './blueprint-member-types';
import { useUiEventDraft } from './UiEventSidebar';
import './blueprint-interface.css';

const interfaceTypes = (Object.keys(blueprintTypeNames) as BlueprintDataType[]).filter(type => type !== 'exec' && type !== 'uiObject');
const referenceTypes: readonly BlueprintDataType[] = ['asset', 'scene', 'character', 'ui', 'component'];
const editedDefault = (type: BlueprintDataType, value: BlueprintValue | undefined) => value === undefined && referenceTypes.includes(type) ? '' : value;
type InterfacePatch = Extract<BlueprintInterfaceChange, { kind: 'update' }>['patch'];

type LocateOutputGap = (endpoint?: BlueprintOutputEndpoint) => void;

function BlueprintOutputStatus({ project, graph, pin, locate, locateGap, repair }: {
  project: Project; graph: BlueprintGraph; pin: BlueprintPin; locate(id: string): void; repair?: (request: BlueprintOutputRepair) => void;
  locateGap?: LocateOutputGap;
}) {
  const coverage = useMemo(() => blueprintOutputCoverage(graph, pin.id), [graph, pin.id]);
  const { writers, problem, gaps } = coverage;
  const [choice, setChoice] = useState<BlueprintOutputEndpoint>();
  const gap = gaps.find(item => item.nodeId === choice?.nodeId && item.pinId === choice.pinId) ?? gaps[0];
  useEffect(() => () => locateGap?.(), [graph, pin.id, locateGap]);
  useEffect(() => {
    if (!choice || gaps.some(item => item.nodeId === choice.nodeId && item.pinId === choice.pinId)) return;
    setChoice(undefined); locateGap?.();
  }, [choice, gaps, locateGap]);
  const request = useMemo(() => blueprintOutputRepair(project, graph, pin.id, coverage), [project, graph, pin.id, coverage]);
  const source = request && graph.nodes.find(node => node.id === request.source.nodeId);
  const warning = pin.defaultValue === undefined ? '可能没有返回值' : '可能沿用默认值';
  return <div className="blueprint-output-status" role="group" aria-label={`${pin.name}的写入位置`}>
    {gaps.length > 1 && <label className="blueprint-output-gaps">{gaps.length} 个出口可能未写入
      <select aria-label="选择缺口" value={gaps.indexOf(gap)} onChange={event => {
        const endpoint = gaps[Number(event.target.value)];
        setChoice(endpoint); locateGap?.(endpoint);
      }}>
        {gaps.map((item, index) => <option key={`${item.nodeId}:${item.pinId}`} value={index}>{index + 1}. {item.label}</option>)}
      </select>
    </label>}
    <span aria-live="polite">{problem ? `无法自动检查所有路线。${problem}` : gap ? `「${gap.label}」${gap.beforeReturn ? '返回前' : '结束时'}可能未写入，${warning}` : '每条路线都有写入'}</span>
    <div className="blueprint-output-links">
      {writers.length > 0 && <button type="button" className="text-button" onClick={() => locate(writers[0].id)}>定位写入</button>}
      {gap && <button type="button" className="text-button" onClick={() => locateGap ? locateGap(gap) : locate(gap.nodeId)}>定位缺口</button>}
      {writers.length > 1 && <span>共 {writers.length} 处写入</span>}
    </div>
    {repair && request && source && <div className="blueprint-output-links">
      <span>沿用「{source.name} · {request.source.label}」补 {request.plan.groups.length} 处</span>
      <button type="button" className="small-button" onClick={() => repair(request)}>补齐写入</button>
    </div>}
  </div>;
}

export function BlueprintOutputNavigation({ graph, pin, nodeId, locate }: {
  graph: BlueprintGraph; pin: BlueprintPin; nodeId: string; locate(id: string): void;
}) {
  const writers = blueprintOutputWriters(graph, pin.id);
  const index = writers.findIndex(writer => writer.id === nodeId);
  if (index < 0 || writers.length < 2) return null;
  return <div className="blueprint-output-links" role="group" aria-label={`${pin.name}的写入位置`}>
    <span aria-live="polite">写入位置 {index + 1} / {writers.length}</span>
    <button type="button" className="text-button" onClick={() => locate(writers[(index + 1) % writers.length].id)}>下一处写入</button>
  </div>;
}

/** Inputs and outputs use the same compact member browser as variables; only the selected definition is expanded. */
export function BlueprintInterfaceMembers({ project, graph, direction, onChange, add, canAddNode = !!add, label: memberLabel, locate, locateGap, repair }: {
  project: Project; graph: BlueprintGraph; direction: BlueprintPin['direction']; onChange(change: BlueprintInterfaceChange): boolean;
  add?: (type: BlueprintNodeType, properties: Record<string, BlueprintValue>) => void; canAddNode?: boolean; label?: string;
  locate?: (id: string) => void;
  locateGap?: LocateOutputGap;
  repair?: (request: BlueprintOutputRepair) => void;
}) {
  const pins = direction === 'input' ? graph.exposedInputs : graph.exposedOutputs;
  const instanceFields = direction === 'input' && !!graph.componentDefinition;
  const instanceTarget = (pin: BlueprintPin) => instanceFields && pin.dataType === 'component';
  const fieldTypes = instanceFields ? interfaceTypes.filter(type => ['string', 'number', 'boolean', 'component'].includes(type)) : interfaceTypes;
  const label = memberLabel ?? (direction === 'input' ? '输入参数' : '输出结果'), shortLabel = memberLabel ?? (direction === 'input' ? '输入' : '输出');
  const [query, setQuery] = useState(''), [selectedId, setSelectedId] = useState<string>();
  const [draft, setDraft] = useUiEventDraft<BlueprintPin | undefined>(`graph-interface:${graph.id}:${direction}:draft`, undefined);
  const [useError, setUseError] = useState('');
  const addButton = useRef<HTMLButtonElement>(null);
  const deleting = useRef<{ id: string; origin: HTMLElement | null } | undefined>(undefined);
  const memberFocus = useBlueprintMemberFocus();
  const filtered = pins.filter(pin => pin.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const selected = filtered.find(pin => pin.id === selectedId) ?? filtered[0];
  const passOutput = direction === 'output' && !!selected && graph.actionModule?.passOutputId === selected.id;
  const nameProblem = draft && blueprintMemberNameProblem(draft.name, pins);
  useEffect(() => {
    // Creation may have waited for the existing caller-impact dialog. Close only once it was actually applied.
    if (draft && pins.some(pin => pin.id === draft.id)) { memberFocus.request(draft.id); setSelectedId(draft.id); setDraft(undefined); }
    if (deleting.current && !pins.some(pin => pin.id === deleting.current!.id)) {
      if (!deleting.current.origin?.isConnected && document.activeElement === document.body) memberFocus.request();
      deleting.current = undefined;
    }
  }, [pins, draft]);
  const cancel = () => { setDraft(undefined); addButton.current?.focus({ preventScroll: true }); };
  const typePatch = (dataType: BlueprintDataType): InterfacePatch => ({ dataType, defaultValue: referenceTypes.includes(dataType) ? undefined : defaultBlueprintValue(dataType) });
  const edit = (pin: BlueprintPin, patch: InterfacePatch) => onChange({ kind: 'update', direction, pinId: pin.id, patch });
  const typeSelect = (pin: BlueprintPin, ariaLabel: string, apply: (patch: InterfacePatch) => void) => <BlueprintMemberTypePicker label={ariaLabel} value={pin.dataType} types={fieldTypes} onChange={type => apply(typePatch(type))} />;
  const reference = (pin: BlueprintPin): BlueprintMemberReference => ({ version: 1, projectId: project.id, kind: direction, graphId: graph.id, id: pin.id });
  const use = (pin: BlueprintPin) => {
    try { const action = blueprintMemberAccess(project, graph, reference(pin)).actions[0]; setUseError(''); add?.(action.type, action.properties); }
    catch (error) { setUseError(error instanceof Error ? error.message : String(error)); }
  };
  const help = (pin: BlueprintPin) => <div className="blueprint-member-help"><p>{blueprintMemberTypes[pin.dataType].description}</p><small>{blueprintMemberTypes[pin.dataType].example}</small></div>;
  return <section ref={memberFocus.ref} className="blueprint-interface-members" aria-label={label} data-interface-direction={direction}>
    <div className="blueprint-member-heading"><strong>{label}<small>{pins.length}</small></strong><button type="button" ref={addButton} className="blueprint-member-add" aria-label={'添加' + shortLabel} title={'添加' + shortLabel} aria-expanded={!!draft} disabled={pins.length >= (direction === 'input' ? maxBlueprintInputs : maxBlueprintOutputs)} onClick={() => {
      if (draft) { cancel(); return; }
      setQuery(''); setDraft({ id: makeId(direction === 'input' ? 'bpin' : 'bpout'), name: '', direction, dataType: 'number', required: false, defaultValue: 0 });
    }}><Plus size={14} /><span>新增</span></button></div>
    <p className="blueprint-note">{direction === 'input' ? '调用这张蓝图时传入的值，只读取。拖到画布即可使用。' : '这张蓝图交回的结果。拖到画布写入，调用完成后返回。'}</p>
    {draft && <form className="blueprint-member-draft" aria-label={'创建' + label} onKeyDown={event => {
      if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
      if (event.nativeEvent.isComposing || event.keyCode === 229) { if (event.key === 'Enter') event.preventDefault(); return; }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
    }} onSubmit={event => { event.preventDefault(); if (!nameProblem) onChange({ kind: 'add', direction, pin: { ...draft, name: draft.name.trim() } }); }}>
      <div className="blueprint-member-draft-identity"><input autoFocus aria-label={'新' + label + '名称'} aria-invalid={!!draft.name && !!nameProblem} maxLength={120} placeholder={direction === 'input' ? '名称，如目标场景' : '名称，如是否完成'} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} />{typeSelect(draft, '新' + label + '类型', patch => setDraft({ ...draft, ...patch }))}</div>
      {help(draft)}
      {!instanceTarget(draft) && (draft.defaultValue !== undefined || referenceTypes.includes(draft.dataType)) && <label className={'blueprint-member-field' + (draft.dataType === 'asset' ? ' blueprint-member-field-wide' : '')}><span>默认值</span><BlueprintValueInput project={project} label={'新' + label + '默认值'} type={draft.dataType} value={draft.defaultValue} onChange={value => setDraft({ ...draft, defaultValue: editedDefault(draft.dataType, value) })} /></label>}
      <details className="blueprint-member-options"><summary>{instanceTarget(draft) ? '实例要求' : '默认值与调用要求'}</summary>{!instanceTarget(draft) && <label className="blueprint-member-check"><input type="checkbox" aria-label={'新' + label + '使用默认值'} checked={draft.defaultValue !== undefined} onChange={event => setDraft({ ...draft, defaultValue: event.target.checked ? defaultBlueprintValue(draft.dataType) : undefined })} />使用默认值</label>}{direction === 'input' && <label className="blueprint-member-check"><input type="checkbox" aria-label="新输入参数调用时必填" checked={draft.required} onChange={event => setDraft({ ...draft, required: event.target.checked })} />调用时必填</label>}</details>
      {draft.name && nameProblem && <p className="blueprint-member-error" role="status">{nameProblem}</p>}
      <div className="blueprint-member-draft-footer"><button type="button" onClick={cancel}>取消</button><button type="submit" disabled={!!nameProblem}>{'创建' + shortLabel}</button></div>
    </form>}
    <BlueprintMemberList query={query} onQuery={setQuery} label={'搜索' + label} searchable={pins.length > 0}>
      {filtered.map(pin => <div key={pin.id} className="blueprint-member-row" data-blueprint-member-id={pin.id} data-interface-pin-id={pin.id} data-selected={!draft && selected?.id === pin.id || undefined}>
        <BlueprintMemberButton name={pin.name} type={pin.dataType} typeName={blueprintMemberTypes[pin.dataType].name} selected={!draft && selected?.id === pin.id} label={'编辑' + label + ' ' + pin.name} onSelect={() => { setDraft(undefined); setSelectedId(pin.id); setUseError(''); }} dragHint={direction === 'input' ? '拖到画布读取这个输入' : '拖到画布写入这个结果'} onDragStart={canAddNode ? event => { event.stopPropagation(); event.dataTransfer.setData(BLUEPRINT_MEMBER_MIME, JSON.stringify(reference(pin))); event.dataTransfer.effectAllowed = 'copy'; } : undefined} />
        <BlueprintMemberActions actions={[{ label: direction === 'input' ? '读取' : '写入结果', ariaLabel: (direction === 'input' ? '读取输入 ' : '写入输出 ') + pin.name, title: direction === 'input' ? '添加读取输入节点：' + pin.name : '添加写入输出节点：' + pin.name, disabled: !canAddNode, onClick: () => use(pin) }]} />
      </div>)}
      {!filtered.length && !draft && <p className="blueprint-member-empty">{pins.length ? '没有匹配的' + label + '。' : '暂无' + label + '，点击 ＋ 添加。'}</p>}
    </BlueprintMemberList>
    {!draft && selected && <div key={selected.id} className="blueprint-member-details blueprint-interface-card" data-interface-details-id={selected.id}>
      <header><strong>{selected.name}</strong><button type="button" className="blueprint-member-remove" disabled={passOutput} aria-label={`删除${label} ${selected.name}`} title={passOutput ? '请先解除动作模块的放行条件' : '删除' + label} onClick={() => { deleting.current = { id: selected.id, origin: document.activeElement as HTMLElement | null }; if (!onChange({ kind: 'remove', direction, pinId: selected.id })) deleting.current = undefined; }}><Trash2 size={13} /></button></header>
      {direction === 'output' && locate && supportsBlueprintParameterPromotion(graph) && <BlueprintOutputStatus project={project} graph={graph} pin={selected} locate={locate} locateGap={locateGap} repair={repair} />}
      <label className="blueprint-member-field"><span>名称</span><BlueprintMemberName value={selected.name} label={`${label}名称 ${selected.name}`} problem={value => blueprintMemberNameProblem(value, pins, selected.id)} onCommit={value => edit(selected, { name: value })} /></label>
      {passOutput ? <p className="blueprint-note">类型：开关 · 作为放行条件，必须由本次执行写入。</p> : <label className="blueprint-member-field"><span>类型</span>{typeSelect(selected, `${selected.name}的数据类型`, patch => edit(selected, patch))}</label>}
      {help(selected)}
      {!instanceTarget(selected) && !passOutput && <label className="blueprint-member-check"><input type="checkbox" aria-label={`${selected.name}使用默认值`} checked={selected.defaultValue !== undefined} onChange={event => edit(selected, { defaultValue: event.target.checked ? defaultBlueprintValue(selected.dataType) : undefined })} />使用默认值</label>}
      {instanceTarget(selected) && !!selected.defaultValue && <button type="button" className="text-button" onClick={() => edit(selected, { defaultValue: undefined })}>清除失效的固定目标：{String(selected.defaultValue)}</button>}
      {!instanceTarget(selected) && !passOutput && (selected.defaultValue !== undefined || referenceTypes.includes(selected.dataType)) && <label className={'blueprint-member-field' + (['asset', 'character'].includes(selected.dataType) ? ' blueprint-member-field-wide' : '')}><span>默认值</span>{direction === 'input' ? <BlueprintParameterValue project={project} graph={graph} label={`${selected.name}的默认值`} pin={selected} value={selected.defaultValue ?? defaultBlueprintValue(selected.dataType)} onChange={value => edit(selected, { defaultValue: value })} /> : <BlueprintValueInput project={project} label={`${selected.name}的默认值`} type={selected.dataType} value={selected.defaultValue} onChange={value => edit(selected, { defaultValue: editedDefault(selected.dataType, value) })} />}</label>}
      {direction === 'input' && <label className="blueprint-member-check"><input type="checkbox" aria-label={`${selected.name}调用时必填`} checked={selected.required} onChange={event => edit(selected, { required: event.target.checked })} />调用时必填</label>}
      <label className="blueprint-member-field"><span>说明</span><textarea aria-label={`${selected.name}的说明`} maxLength={2000} value={selected.description ?? ''} onChange={event => edit(selected, { description: event.target.value || undefined })} /></label>
    </div>}
    {useError && <p className="blueprint-member-error" role="alert">{useError}</p>}
  </section>;
}

export function BlueprintUsageList({ project, graphId, onLocate, canLocate }: {
  project: Project; graphId: string; onLocate(usage: BlueprintUsage): void; canLocate(usage: BlueprintUsage): boolean;
}) {
  const usages = useMemo(() => blueprintUsages(project, graphId), [project, graphId]);
  return <section className="blueprint-usage-section" aria-label="模块调用位置"><h3>调用与绑定 · {usages.length}</h3>
    <p className="blueprint-note">列出直接调用与事件绑定（含派生界面方案），不代表每个位置都会执行。各处未填写的参数沿用模块默认值。</p>
    {usages.length ? <ul>{usages.map(usage => <li key={usage.key}>{canLocate(usage)
      ? <button className="text-button" title={'定位：' + usage.label} onClick={() => onLocate(usage)}>{usage.label}</button>
      : <span>{usage.label}<small>在对应资源属性中查看</small></span>}</li>)}</ul> : <p className="blueprint-note">尚未被其他图、剧情或页面调用。</p>}
  </section>;
}

export function BlueprintInterfaceChangeDialog({ project, graphId, change, onClose, onApply }: {
  project: Project; graphId: string; change: BlueprintInterfaceChange; onClose(): void; onApply(confirmationKey: string): string | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null), returnFocus = useRef(document.activeElement as HTMLElement | null);
  const focusPanel = useRef(returnFocus.current?.closest('.blueprint-interface-members'));
  const [error, setError] = useState('');
  const result = useMemo(() => { try { return { plan: inspectBlueprintInterfaceChange(project, graphId, change) }; } catch (error) { return { error: String(error) }; } }, [project, graphId, change]);
  useEffect(() => {
    const element = dialog.current; element?.showModal();
    return () => { element?.close(); restoreBlueprintMemberFocus(returnFocus.current, focusPanel.current); };
  }, []);
  const submit = () => { if (result.plan) setError(onApply(result.plan.confirmationKey) ?? ''); };
  return createPortal(<dialog ref={dialog} className="blueprint-interface-dialog" aria-label="确认接口修改" onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => {
    event.stopPropagation();
    if (['F5', 'F6'].includes(event.key) || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
  }}><form onSubmit={event => { event.preventDefault(); submit(); }}>
    <header><h2>确认接口修改</h2><button type="button" className="small-button" aria-label="关闭接口影响预览" onClick={onClose}>关闭</button></header>
    <div className="blueprint-interface-dialog-body"><p>当前模块有 {result.plan?.callCount ?? 0} 处直接调用或绑定。接口与调用者会在同一次编辑中同步；一次撤销可以恢复。取消不会修改工程。</p>
      {result.plan && <><h3>需要检查的影响 · {result.plan.impacts.length}</h3><ul>{result.plan.impacts.map(impact => <li key={impact.key} data-impact-kind={impact.kind}><strong>{impact.label}</strong><p>{impact.message}</p></li>)}</ul>
        {!result.plan.impacts.length && <p>调用位置已更新，当前没有失效连接或参数。</p>}
        <p className="blueprint-note">类型不兼容的连线与填写值保留并由诊断提示，不会被悄悄强制转换。删除参数会断开相应连线；引用旧参数的读取/写入节点仍需修复。</p></>}
      {(error || result.error) && <p role="alert">{error || result.error}</p>}
    </div><footer><button type="button" className="small-button" autoFocus onClick={onClose}>取消</button><button type="submit" className="primary" disabled={!result.plan}>确认修改</button></footer>
  </form></dialog>, document.body);
}
