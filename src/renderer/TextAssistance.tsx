import { textareaOffsetPoint } from './text-wrap-layout';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Check, ChevronRight, Code2, UserRound, X } from 'lucide-react';
import type { TextAssistance as Assistance, TextCompletion } from '../core/text-completion';
import { textTransformEdit, type TextTransformEditor } from '../core/text-completion';
import './text-command-parameters.css';
import type { Project } from '../core/model';
import { serializeParameterValue, textReference } from '../core/text-script';
import { UiAssetSelect } from './AssetPicker';
import type { AssetUrl } from './StageEditor';
import { NumberInput } from './NumberInput';
import { NumericEditContext } from './NumericEditContext';
import type { TextParameterBundle } from '../core/text-parameter-bundles';
import { TextParameterBundleFields } from './TextParameterBundleFields';
import { argumentValue } from '../core/text-arguments';
import { headingParameterValueSchema, legacyHeadingParameters } from '../core/story-heading-parameters';

/** Position a popup by the native caret without moving focus away from the IME. */
export function TextAssistance({ project, assistance, input, selected, onSelect, assetUrl, visibleItems, collapsed, onToggleGroup, onMove, onBrowseChange, pendingValue, pendingBundle, onQueryChange, onCancel }: {
  project: Project;
  assistance: Assistance; input: RefObject<HTMLTextAreaElement | null>; selected: number; onSelect: (item: TextCompletion) => void; assetUrl: AssetUrl;
  visibleItems: TextCompletion[]; collapsed: Set<string>; onToggleGroup: (group: string) => void; onMove: (direction: number) => void;
  onBrowseChange?: (open: boolean) => void;
  pendingValue?: string; onQueryChange?: (query: string) => void; onCancel?: () => void;
  pendingBundle?: TextParameterBundle;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!(event.target as Element).closest('.asset-picker-dialog') && !root.current?.contains(event.target as Node) && !input.current?.contains(event.target as Node)) onBrowseChange?.(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [input, onBrowseChange]);
  useLayoutEffect(() => {
    const element = root.current;
    const wheel = (event: WheelEvent) => { const list = (event.target as Element).closest<HTMLElement>('.text-signature') ?? element?.querySelector<HTMLElement>('.text-completion-list'); if (!list) return; event.preventDefault(); event.stopPropagation(); list.scrollTop += event.deltaY * (event.deltaMode === 1 ? 24 : 1); };
    element?.addEventListener('wheel', wheel, { passive: false });
    return () => element?.removeEventListener('wheel', wheel);
  }, []);
  const groups = [...new Set((assistance.parameterGroups ? visibleItems : assistance.items).map(item => item.group ?? '建议'))];
  const [position, setPosition] = useState<{ left: number; top: number; maxHeight: number }>();
  useLayoutEffect(() => {
    const textarea = input.current, popup = root.current;
    if (!textarea || !popup) return;
    const place = () => {
      const parent = popup.offsetParent as HTMLElement | null; if (!parent) return;
      const style = getComputedStyle(textarea), bounds = textarea.getBoundingClientRect(), outer = parent.getBoundingClientRect();
      const caret = textarea.selectionStart;
      const point=textareaOffsetPoint(textarea,caret);
      const lineHeight = parseFloat(style.lineHeight) || 22;
      const x=bounds.left-outer.left+point.x-textarea.scrollLeft;
      const y=bounds.top-outer.top+point.y-textarea.scrollTop;
      if (y < -lineHeight || y > outer.height) { setPosition(undefined); return; }
      const height = Math.min(popup.scrollHeight || 260, 400, outer.height - 16);
      const below = y + lineHeight + 4;
      setPosition({ left: Math.max(6, Math.min(x, outer.width - popup.offsetWidth - 8)), top: below + height < outer.height ? below : Math.max(8, y - height - 4), maxHeight: Math.max(80, Math.min(400, outer.height - 16)) });
    };
    place(); textarea.addEventListener('scroll', place);
    const observer = new ResizeObserver(place); observer.observe(textarea);
    return () => { textarea.removeEventListener('scroll', place); observer.disconnect(); };
  }, [assistance, input]);
  useLayoutEffect(() => {
    const list = root.current?.querySelector<HTMLElement>('.text-completion-list');
    const item = list?.querySelector<HTMLElement>('[aria-selected=true]');
    if (!list || !item) return;
    const top = item.offsetTop - list.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + item.offsetHeight - list.clientHeight;
  }, [selected, assistance.items.length]);
  useLayoutEffect(() => {
    const list = root.current?.querySelector<HTMLElement>('.text-signature');
    const target = list?.querySelector<HTMLElement>('.text-parameter-bundle-editor') ?? list?.querySelector<HTMLElement>('.text-transform-fields') ?? list?.querySelector<HTMLElement>('.text-parameter-button.active');
    if (!list || !target) return;
    const bounds = list.getBoundingClientRect(), item = target.getBoundingClientRect();
    if (item.top < bounds.top) list.scrollTop -= bounds.top - item.top + 4;
    else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom + 4;
  }, [assistance.parameterIndex, !!assistance.transform, pendingBundle?.id]);
  const field = assistance.signature?.parameters[assistance.parameterIndex ?? 0];
  const renderedBundles = new Set<string>();
  const parameterButton = (index: number, branchSelected?: boolean, label?: string) => {
    const parameter = assistance.signature!.parameters[index];
    const bundle = assistance.parameterBundles?.find(bundle => bundle.fields.some(field => field.parameter.name === parameter.name));
    if (bundle) {
      if (renderedBundles.has(bundle.id)) return null;
      renderedBundles.add(bundle.id);
      const configured = bundle.fields.some(field => !!assistance.parameterValues?.[field.parameter.name]);
      return <button type="button" key={`bundle:${bundle.id}`} className={`text-parameter-button${pendingBundle?.id === bundle.id ? ' active' : ''}`} data-configured={configured} aria-label={`填写${bundle.name}`} aria-description={configured ? '已设置' : '未设置，沿用默认'} title={bundle.problem ?? `${bundle.name} · ${configured ? '已设置' : '未设置，沿用默认'}`} disabled={!!bundle.problem} onClick={() => onSelect({ id: `bundle-open:${bundle.id}`, label: bundle.name, kind: '参数组入口', detail: '', insertText: '' })}>{bundle.name}</button>;
    }
    const edit = assistance.parameterEdits?.find(item => item.id === 'parameter:' + index);
    const configured = !!assistance.parameterValues?.[parameter.name];
    const status = configured ? '已设置' : parameter.requiresValue ? '必填，无可用默认值' : '未设置，沿用默认';
    return (!assistance.parameterEdits || edit) && <button type="button" key={index} className={`text-parameter-button${!pendingBundle && index === assistance.parameterIndex ? ' active' : ''}`} data-configured={configured} title={edit?.problem ?? `${parameter.name} · ${status}`} disabled={!!edit?.problem} aria-pressed={branchSelected} aria-label={`填写${parameter.name}`} aria-description={status} onClick={() => { if (edit && !edit.problem) onSelect(edit); }}>
      {label ?? (parameter.name === '站位预设' ? '站位' : parameter.name === '立绘构图' ? '构图' : parameter.name)}
      {parameter.requiresValue && !configured && '（必填）'}
    </button>;
  };
  const transform = !pendingBundle && assistance.transform && <TransformFields editor={assistance.transform} onSelect={onSelect} onCancel={onCancel} onReturn={() => input.current?.focus({ preventScroll: true })} />;
  return <div ref={root} className={`text-assistance${assistance.columns === 2 ? ' text-assistance-grid' : ''}`} style={position ? { ...position, visibility: 'visible' } : { visibility: 'hidden' }} onPointerDownCapture={event => { if ((event.target as HTMLElement).closest('label')) onBrowseChange?.(true); }} onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing && !event.defaultPrevented && !(event.target as Element).closest('.asset-picker-dialog')) { event.preventDefault(); event.stopPropagation(); onCancel?.(); } }} onMouseDown={event => { if ((event.target as HTMLElement).closest('input,select')) onBrowseChange?.(true); else if (!(event.target as HTMLElement).closest('dialog')) event.preventDefault(); }} onFocusCapture={event => { if ((event.target as HTMLElement).matches('input,select')) onBrowseChange?.(true); }} onBlurCapture={event => { if (event.relatedTarget instanceof Element && !event.relatedTarget.closest('.asset-picker-dialog') && !event.currentTarget.contains(event.relatedTarget)) onBrowseChange?.(false); }}>
    {assistance.signature && <div className="text-signature" role="note" aria-label={assistance.syntax === 'heading' ? '目录参数提示' : '指令参数提示'}><strong>{assistance.syntax === 'heading' ? '#' : '@'}{assistance.signature.name}</strong>
      {assistance.parameterGroups ? <div className="text-parameter-flow">{assistance.parameterGroups.flatMap(group => {
        const choices = assistance.parameterChoices?.filter(choice => choice.group === group.name) ?? [];
        const grouped = new Set(choices.flatMap(choice => [choice.selector, ...choice.alternatives.flatMap(alternative => alternative.fields)]));
        const ordinary = group.indices.filter(index => !grouped.has(assistance.signature!.parameters[index].name));
        return [
          ...choices.map(choice => <span key={choice.id} className="text-parameter-choice" role="group" aria-label={`${group.name}方式`}>{choice.alternatives.map(alternative => <span key={alternative.id} className="text-parameter-alternative" data-selected={alternative.selected}>
            {alternative.fields.length ? group.indices.filter(index => alternative.fields.includes(assistance.signature!.parameters[index].name)).map(index => parameterButton(index, alternative.selected, choice.id === 'transition' && alternative.id === 'dissolve' ? '叠化时长' : undefined)) : <button type="button" className="text-parameter-button" data-configured={alternative.selected && !!choice.selector && !!assistance.parameterValues?.[choice.selector]} aria-pressed={alternative.selected} title={alternative.problem} disabled={!alternative.selected && !alternative.change} onClick={() => { if (!alternative.selected && alternative.change) onSelect(alternative.change); }}>{alternative.name}</button>}
          </span>)}</span>),
          ...ordinary.map(index => parameterButton(index)),
        ];
      })}</div> : <span className="text-parameter-buttons">{assistance.signature.parameters.map((_, index) => parameterButton(index))}</span>}
      {transform}
      {pendingBundle && <TextParameterBundleFields key={`${pendingBundle.id}:${pendingBundle.line}`} bundle={pendingBundle} onSelect={onSelect} onCancel={onCancel}/>}
      {pendingValue !== undefined && !pendingBundle && !transform && field && <ParameterValue key={`${assistance.parameterIndex}:${pendingValue}`} name={field.name} numeric={field.kind === 'number'} scalar={assistance.syntax === 'heading' && !(legacyHeadingParameters as readonly string[]).includes(field.name)} value={pendingValue} onQueryChange={onQueryChange} onCancel={onCancel} onSelect={onSelect} />}
      {!pendingBundle && <small>{field?.detail ?? assistance.signature.detail}</small>}
      {!pendingBundle && assistance.resource && <UiAssetSelect project={project} assetUrl={assetUrl} {...assistance.resource} buttonOnly allowEmpty={assistance.items.some(item => item.id === 'none')} empty="无" label={field?.name ?? '指令素材'} onBrowserOpenChange={open => { if (!open) input.current?.focus({ preventScroll: true }); onBrowseChange?.(open); }} onChange={id => { const asset = project.assets.find(asset => asset.id === id); if (asset) onSelect({ id: asset.id, label: asset.name, detail: '', kind: '资源', insertText: serializeParameterValue(textReference(asset.name, asset.id)) }); else if (!id) onSelect({ id: 'none', label: '无', detail: '', kind: '资源', insertText: '无' }); }} />}
    </div>}
    {visibleItems.length > 0 && <div id="text-completion-list" className="text-completion-list" role="listbox" aria-label="文本补全建议">{groups.map(group => <section key={group}>{group !== '建议' && !assistance.parameterGroups && <button type="button" className="menu-group-toggle" aria-expanded={!!assistance.query || !collapsed.has(group)} onClick={() => onToggleGroup(group)}><ChevronRight size={12} />{group}</button>}{visibleItems.filter(item => (item.group ?? '建议') === group).map(item => { const index = visibleItems.findIndex(candidate => candidate.id === item.id); return <button type="button" role="option" aria-selected={index === selected} id={`text-completion-${index}`} key={item.id} onClick={() => onSelect(item)}>
      {item.assetId ? <img src={assetUrl(item.assetId)} alt="" /> : item.kind === '说话人' || item.kind === '角色' ? <UserRound size={14} /> : <Code2 size={14} />}<span><strong>{item.label}</strong>{item.detail && item.detail !== item.kind && <small>{item.detail}</small>}</span>{!assistance.signature && <em>{item.kind}</em>}
    </button>; })}</section>)}</div>}
    {visibleItems.length > 0 && <div className="text-completion-help">滚轮滚动 · {assistance.columns === 2 ? '方向键' : '↑↓'} 选择 · Enter / Tab 补全 · Esc 收起</div>}
  </div>;
}

function TransformFields({ editor, onSelect, onReturn, onCancel }: { editor: TextTransformEditor; onSelect: (item: TextCompletion) => void; onReturn: () => void; onCancel?: () => void }) {
  const [draft, setDraft] = useState(editor);
  const current = useRef(editor), baseline = useRef<TextTransformEditor | undefined>(undefined);
  useLayoutEffect(() => () => { baseline.current = undefined; }, []);
  useEffect(() => { current.current = editor; baseline.current = undefined; setDraft(editor); }, [editor]);
  const confirm = () => {
    const value = current.current;
    onSelect({ id: 'transform-edit', label: '变换', detail: '', kind: '变换', insertText: JSON.stringify(value.value), replaceStart: editor.start, replaceEnd: editor.end, openParameters: true });
  };
  return <NumericEditContext.Provider value={{ begin: () => { baseline.current ??= current.current; }, finish: cancel => {
    const before = baseline.current; baseline.current = undefined;
    if (!before) return;
    if (cancel) { current.current = before; setDraft(before); }
    else if (before !== current.current) confirm();
  } }}><div className="text-transform-fields" role="group" aria-label="变换明细">{draft.fields.map(field => <label key={field.name}><span className="field-label">{field.name === '横向位置' ? '横向' : field.name === '纵向位置' ? '纵向' : field.name}</span><NumberInput type="number" step={field.key === '旋转' ? 1 : .01} min={field.min} max={field.max} aria-label={`变换${field.name}`} value={field.value} onChange={event => {
    const value = event.target.valueAsNumber;
    const next = { ...current.current, value: JSON.parse(textTransformEdit(current.current, field, value).insertText) as Record<string, unknown>, fields: current.current.fields.map(item => item.name === field.name ? { ...item, value } : item) };
    current.current = next; setDraft(next);
  }} onKeyDown={event => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') { event.preventDefault(); onReturn(); }
  }} /></label>)}<button type="button" className="text-parameter-confirm" aria-label="确认变换" title="确认变换" onClick={confirm}><Check size={14}/></button><button type="button" className="text-parameter-confirm" aria-label="取消参数编辑" title="取消" onClick={onCancel}><X size={14}/></button></div></NumericEditContext.Provider>;
}

function ParameterValue({ name, numeric, scalar, value, onQueryChange, onCancel, onSelect }: { name: string; numeric: boolean; scalar?: boolean; value: string; onQueryChange?: (query: string) => void; onCancel?: () => void; onSelect: (item: TextCompletion) => void }) {
  const [draft, setDraft] = useState(value);
  const current = useRef(value), baseline = useRef<string | undefined>(undefined);
  useLayoutEffect(() => () => { baseline.current = undefined; }, []);
  const encoded = (raw: string) => {
    if (!raw.trim() || numeric && !Number.isFinite(Number(raw))) return;
    if (!scalar) return raw;
    try {
      const parsed = headingParameterValueSchema.safeParse(argumentValue(raw));
      if (parsed.success) return typeof parsed.data === 'string' ? JSON.stringify(parsed.data) : serializeParameterValue(parsed.data);
    } catch { return; }
  };
  const valid = encoded(draft) !== undefined;
  const confirm = () => { const insertText = encoded(current.current); if (insertText !== undefined) onSelect({ id: 'parameter-value', label: name, detail: '', kind: '参数值', insertText, openParameters: true }); };
  return <NumericEditContext.Provider value={{ begin: () => { baseline.current ??= current.current; }, finish: cancel => { const before = baseline.current; baseline.current = undefined; if (before === undefined) return; if (cancel) { current.current = before; setDraft(before); onQueryChange?.(''); } else if (before !== current.current) confirm(); } }}><div className="text-parameter-value"><label><span className="field-label">{name}</span><NumberInput type={numeric ? 'number' : 'text'} step={.1} aria-label={`${name}参数值`} value={draft} placeholder="选择或输入值" onChange={event => { current.current = event.target.value; setDraft(event.target.value); onQueryChange?.(event.target.value); }} onKeyDown={event => { if (event.nativeEvent.isComposing) return; if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (!numeric) confirm(); } }} /></label><button type="button" disabled={!valid} aria-label={`确认${name}`} title="确认" onClick={confirm}><Check size={14}/></button><button type="button" aria-label="取消参数编辑" title="取消" onClick={onCancel}><X size={14}/></button></div></NumericEditContext.Provider>;
}
