import { useId, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import { uiInteractionIconLabels, uiInteractionIconSearch } from '../core/ui-inspector-appearance';
import { convertUiControlToObject, insertUiObject } from '../core/ui-objects';
import { uiObjectComponentHasInput } from '../core/ui-object-projection';
import { uiAncestors } from '../core/ui-hierarchy';
import { uiInstalledComponentType, type UiObjectInventory } from '../core/ui-object-inventory';
import { setUiButtonBehavior, uiButtonBehaviorInstalled, uiButtonBehaviorNames, uiButtonBehaviorProblem, type UiButtonBehavior } from '../core/ui-button-behaviors';
import { splitLegacyUiButton, uiButtonSplitProblem } from '../core/ui-button-split';
import { uiInspectorButtonBehaviorSearchLabels } from '../core/ui-inspector-search';
import { componentName } from '../core/ui-names';
import { UiPropertyGroup } from './UiPropertyGroup';
import { useUiInspectorGroupActive } from './UiInspectorContext';
import { UiButtonBehaviorFields } from './UiButtonBehaviorFields';
import { Field } from './components';
import { UiAssetSelect } from './AssetPicker';
import type { Commit, EditUiComponent } from './editor';
import type { AssetUrl } from './StageEditor';
import './ui-object-components.css';

interface ObjectProps {
  project: Project; component: UiComponent; pageId: string; commit: Commit; disabled: boolean;
  onSelect?: (id: string) => void;
}

export function uiInspectorMemberLabels(inventory?: UiObjectInventory) {
  const members = inventory?.entries.filter(entry => entry.kind === 'component') ?? [];
  const names = new Map<string, number>(), labels = new Map<string, number>(), positions = new Map<string, number>();
  for (const entry of members) {
    names.set(entry.name, (names.get(entry.name) ?? 0) + 1);
    labels.set(entry.label, (labels.get(entry.label) ?? 0) + 1);
  }
  return new Map(members.map(entry => {
    const position = (positions.get(entry.label) ?? 0) + 1;
    positions.set(entry.label, position);
    const name = (names.get(entry.name) ?? 0) > 1 ? entry.label : entry.name;
    const suffix = (labels.get(entry.label) ?? 0) > 1 ? ` #${position}` : '';
    return [entry.id, { name: name + suffix, label: entry.label + suffix }] as const;
  }));
}

export function UiObjectChildren({ project, component, peers, pageId, inventory, commit, disabled, onSelect }: ObjectProps & { peers: UiComponent[]; inventory: ReadonlyMap<string, UiObjectInventory> }) {
  const children = peers.filter(item => !item.objectId && item.parentId === component.id);
  const [problem, setProblem] = useState('');
  return <div className="ui-object-children">
    {children.length ? <ul className="ui-child-list" aria-label="子对象列表">{children.map(child => <li key={child.id}><button type="button" disabled={!onSelect} onClick={() => onSelect?.(child.id)}>{componentName(child)}</button><small title={inventory.get(child.id)?.detail}>{inventory.get(child.id)?.summary}</small></li>)}</ul> : <p className="ui-object-help">当前没有子对象。子对象可单独设置位置和大小，并随此对象移动。</p>}
    <button type="button" className="small-button ui-object-add" disabled={disabled} onClick={() => {
      try {
        let added = false;
        if (commit('添加界面子对象', draft => {
          if (draft.id !== project.id) return;
          insertUiObject(draft, pageId, undefined, { parentId: component.id, name: '子对象', x: 0, y: 0, width: 1, height: 1 }); added = true;
        }, { separate: true }) === false || !added) return;
        setProblem('');
      } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
    }}><Plus size={14} aria-hidden="true" />添加子对象</button>
    {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
  </div>;
}

function UiLegacyButtonSplitAction({ project, component, pageId, disabled, onSplit }: Pick<ObjectProps, 'project' | 'component' | 'pageId' | 'disabled'> & { onSplit: () => void }) {
  const active = useUiInspectorGroupActive(), reasonId = useId();
  const reason = useMemo(() => active ? uiButtonSplitProblem(project, pageId, component.id) : undefined, [active, project, pageId, component.id]);
  return <div>
    <p className="ui-object-help">拆分：把简单文字按钮改为同一对象上的图像、文字和点击交互。原按钮的标识留给点击交互，已有点击事件仍指向它。无法确认等价时不会拆分。</p>
    <button type="button" className="small-button" disabled={disabled || !!reason} aria-describedby={reason ? reasonId : undefined} onClick={onSplit}>拆分为独立组件</button>
    {reason && <p id={reasonId} className="ui-object-help" role="note">不能拆分：{reason}</p>}
  </div>;
}

export function UiObjectConversion({ project, component, pageId, commit, disabled, onSelect }: ObjectProps) {
  const [problem, setProblem] = useState('');
  const protectedStructure = !!(component.template || component.templatePart || component.templateFontSize !== undefined);
  const apply = (label: string, transform: (draft: Project, pageId: string, sourceId: string) => UiComponent) => {
    if (disabled || protectedStructure) return;
    try {
      let rootId: string | undefined;
      if (commit(label, draft => { if (draft.id === project.id) rootId = transform(draft, pageId, component.id).id; }, { separate: true }) === false || !rootId) return;
      setProblem(''); onSelect?.(rootId);
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  };
  const split = component.kind === 'button' && !protectedStructure;
  return <UiPropertyGroup id="convert-ui-object" title="旧结构与转换" searchKeywords="转换 拆分 包装 空对象 组件 旧版控件 模板 组合" summary={protectedStructure ? '保持原模板' : split ? '包装或拆分' : '仅包装'}>
    {protectedStructure ? <p className="ui-object-help">此项使用旧模板或其部件，不能直接拆开。可保留原件，或新建对象预设，核对样式、动作及引用后自行替换。</p> : <>
      <p className="ui-object-help">仅包装：把位置、大小交给新对象，原控件作为一个整体保留，内部外观、操作和蓝图不会拆开。如果原结构不允许包装，会提示原因并保留原件。</p>
      <button type="button" className="small-button" disabled={disabled} onClick={() => apply('仅包装原控件', convertUiControlToObject)}>仅包装为对象（保留原控件）</button>
      {split && <UiLegacyButtonSplitAction project={project} component={component} pageId={pageId} disabled={disabled} onSplit={() => apply('拆分旧按钮为独立组件', splitLegacyUiButton)} />}
    </>}
    {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
  </UiPropertyGroup>;
}

export function UiObjectButtonBehaviors({ project, component, pageId, edit }: { project: Project; component: UiComponent; pageId: string; edit: EditUiComponent }) {
  const behaviors: readonly Exclude<UiButtonBehavior, 'sound'>[] = ['tooltip', 'shortcut'];
  return <>{behaviors.map(behavior => {
    const enabled = uiButtonBehaviorInstalled(component, behavior), name = uiButtonBehaviorNames[behavior], problem = uiButtonBehaviorProblem(project, component, behavior, !enabled);
    return <UiPropertyGroup key={behavior} id={`object-button-${behavior}`} title={name} summary={enabled ? '已启用' : '未启用'} searchKeywords={[`启用${name}`, ...uiInspectorButtonBehaviorSearchLabels(project, component, behavior)]}>
      <Field label={`启用${name}`}><input type="checkbox" aria-label={`启用${name}`} checked={enabled} disabled={!!problem} onChange={event => {
        const next = event.target.checked;
        edit((target, draft) => setUiButtonBehavior(draft, target, behavior, next), { separate: true });
      }} /></Field>
      {enabled && <UiButtonBehaviorFields project={project} component={component} pageId={pageId} behavior={behavior} edit={edit} />}
      {problem && <p className="ui-object-help">{problem}</p>}
    </UiPropertyGroup>;
  })}</>;
}

export function UiObjectInteractionImages({ project, component, peers, assetUrl, edit }: { project: Project; component: UiComponent; peers: UiComponent[]; assetUrl: AssetUrl; edit: EditUiComponent }) {
  const inputs = new Map(peers.filter(item => item.objectId && uiObjectComponentHasInput(item)).map(item => [item.objectId, item]));
  const owner = peers.find(item => item.id === component.objectId);
  const input = inputs.get(component.objectId);
  const ancestorButton = !input && owner && uiAncestors(peers, owner.id).find(ancestor => ancestor.kind === 'button' || inputs.get(ancestor.id)?.kind === 'button');
  const hint = input?.kind === 'button' ? '图片自动跟随同一对象的点击交互状态。更换图标不会修改点击动作。'
    : input ? `此对象由“${input.name || uiInstalledComponentType(input)}”接收输入。若要单独切换交互图标，可将图片和点击交互放到另一个对象。`
    : ancestorButton ? `父级“${componentName(ancestorButton)}”可提供交互状态。请在图片所属对象及中间各级对象的「父级与层级」中开启「跟随父级按钮状态」，不必再添加点击组件。`
    : '可在同一对象上添加点击交互，或让所属对象跟随有点击交互的父级。未连接时仍保留这些图标。';
  return <UiPropertyGroup id="image-interaction-icons" title="交互图标" summary="悬停、按下、选中、禁用" searchKeywords={uiInteractionIconSearch}>
    <p className="ui-object-help">{hint}</p>
    {(Object.keys(uiInteractionIconLabels) as (keyof typeof uiInteractionIconLabels)[]).map(state => {
      const label = uiInteractionIconLabels[state], fallback = (state === 'pressed' || state === 'selected') && component.skin?.hover ? '沿用悬停图标' : '沿用普通图片';
      return <Field key={state} label={label}><UiAssetSelect project={project} kind="image" category="all" label={label} assetUrl={assetUrl} value={component.skin?.[state]} empty={fallback} onChange={value => edit(target => {
        if (value) (target.skin ??= {})[state] = value;
        else if (target.skin) delete target.skin[state];
      })} /></Field>;
    })}
  </UiPropertyGroup>;
}
