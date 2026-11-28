import { useState } from 'react';
import { ArrowUpRight, Layers } from 'lucide-react';
import { UiPropertyGroup } from './UiPropertyGroup';
import { NumberInput } from './NumberInput';
import { effectiveUiComponents, localUiComponents, uiComponentLimit, type Project, type UiComponent } from '../core/model';
import { reparentUiComponent, uiSubtreeIds, uiAncestors, uiHierarchyDepthLimit, uiListOrder } from '../core/ui-hierarchy';
import { captureUiSelection, pasteUiSelection } from '../core/ui-component-clipboard';
import { uiLayoutProblem } from '../core/ui-layout';
import { uiInspectorChildScope } from '../core/ui-inspector-layout';
import { insertUiAuthoringObject } from '../core/ui-object-recipes';
import { uiObjectComponentHasInput } from '../core/ui-object-projection';
import { Field } from './components';
import { UiAssetSelect } from './AssetPicker';
import type { AssetUrl } from './StageEditor';
import { componentName } from './UiNames';
import type { Commit } from './editor';

type ChildObjectsProps = {
  project: Project; component: UiComponent; peers: UiComponent[]; commit: Commit;
  edit: (change: (c: UiComponent) => void) => void; select?: (id?: string) => void;
  section?: 'all' | 'parent' | 'parent-slot' | 'parent-advanced' | 'children' | 'background'; assetUrl?: AssetUrl;
  /** The caller already provides a named inspector group. */
  embedded?: boolean;
};

export function UiChildObjects({ project, component, peers, commit, edit, select, section = 'all', embedded = false, assetUrl }: ChildObjectsProps) {
  const [failure, setFailure] = useState<{ id: string; message: string }>();
  const subtree = uiSubtreeIds(peers, component.id), ordered = uiListOrder(peers.filter(c => !c.objectId && c.page === component.page)), children = ordered.filter(c => c.parentId === component.id);
  const ancestors = uiAncestors(peers, component.id), parent = ancestors[0];
  const inputOwners = new Set(peers.filter(item => item.objectId && item.kind === 'button').map(item => item.objectId));
  const independentInput = component.objectRoot && peers.some(item => item.objectId === component.id && uiObjectComponentHasInput(item));
  const buttonAncestor = ancestors.some(item => item.kind === 'button' || inputOwners.has(item.id)), scope = uiInspectorChildScope(component);
  const customPage = project.ui.customPages.find(p => p.components.some(c => c.id === component.id));
  const pageId = customPage?.id ?? `ui:${component.page}`;
  const local = customPage?.components ?? localUiComponents(project.ui);
  const hasLayoutProblem = [component, ...ancestors].some(c => !!uiLayoutProblem(c));
  const locked = [component, ...ancestors].some(c => c.editor?.locked);
  const canAdd = !locked && !hasLayoutProblem && local.length < uiComponentLimit && ancestors.length < uiHierarchyDepthLimit - 1 && component.width > 0 && component.height > 0;
  const fail = (error: unknown) => setFailure({ id: component.id, message: error instanceof Error ? error.message : String(error) });
  const targetList = (draft: Project) => {
    if (draft.id !== project.id) throw new Error('工程已切换，请重新选择对象后操作。');
    const page = customPage ? draft.ui.customPages.find(p => p.id === customPage.id) : undefined;
    if (customPage && !page) throw new Error('此界面已删除，请重新选择对象。');
    if (!customPage && draft.ui.activeInstanceId !== project.ui.activeInstanceId) throw new Error('界面方案已切换，请重新选择对象。');
    const current = page?.components ?? effectiveUiComponents(draft.ui);
    if (!current.some(c => c.id === component.id && c.page === component.page)) throw new Error('此对象已删除、隐藏或移动，请重新选择。');
    return page?.components ?? localUiComponents(draft.ui);
  };
  const add = (kind: 'image' | 'text' | 'button', background = false, assetId?: string) => {
    const patch: Partial<UiComponent> = { parentId: component.id, childLayer: background ? 'background' : 'foreground', inheritState: kind !== 'button',
      name: background ? '背景' : kind === 'image' ? '子图片' : kind === 'text' ? '子文字' : '子按钮', text: kind === 'text' ? '新的文字' : kind === 'button' ? '按钮' : '',
      x: 0, y: 0, width: 1, height: 1, ...(kind === 'button' ? { action: undefined } : {}), ...(kind === 'image' ? { assetId } : {}),
    };
    try {
      let added = false;
      if (commit(background ? '添加背景图' : '添加界面子对象', draft => {
        targetList(draft);
        insertUiAuthoringObject(draft, pageId, kind, patch);
        added = true;
      }, { separate: true }) === false) return;
      if (added) setFailure(undefined);
    } catch (error) { fail(error); }
  };
  const addProblem = locked ? '请先解锁对象。' : hasLayoutProblem ? '恢复布局版本后可添加子对象。' : '添加子对象需要非零宽高，且不能超过对象数量或层级深度上限。';
  if (section === 'background' && assetUrl) {
    const backgroundIds = new Set(children.filter(child => child.childLayer === 'background').map(child => child.id));
    const images = peers.filter(item => item.kind === 'image' && backgroundIds.has(item.objectId ?? item.id));
    return <><Field label="背景图">{images.length ? <div className="button-row">{images.map(child => <button key={child.id} type="button" className="text-button" disabled={!select} onClick={() => select?.(child.id)}><ArrowUpRight size={12} aria-hidden="true" />{project.assets.find(asset => asset.id === child.assetId)?.name || componentName(child)}</button>)}</div>
      : canAdd ? <UiAssetSelect project={project} assetUrl={assetUrl} kind="image" category="all" label="面板背景图" empty="选择背景图片" onChange={id => { if (id) add('image', true, id); }} /> : <span>{addProblem}</span>}</Field>
      {failure?.id === component.id && <p role="alert">{failure.message}</p>}</>;
  }
  if (section === 'parent-slot') {
    if (!component.parentId) return null;
    return <div className="ui-child-objects ui-child-slot" data-ui-structure-section="parent-slot">
      <Field label="放置位置" hint={component.childLayer === 'background' ? '位于父级图片和文字后方，适合外框和底纹。' : '位于父级图片和文字前方，适合图标和装饰。'}><select aria-label="子对象放置位置" disabled={hasLayoutProblem} value={component.childLayer ?? 'foreground'} onChange={e => edit(c => { c.childLayer = e.target.value as 'background' | 'foreground'; })}><option value="background">父级内容后方（背景）</option><option value="foreground">父级内容前方</option></select></Field>
      {(buttonAncestor || component.inheritState !== undefined) && <Field label="跟随父级按钮状态" hint={independentInput ? '本对象有独立输入，使用自己的交互状态。' : buttonAncestor ? '跟随父对象点击交互的普通、经过、按下和选中状态。跨多层时，中间各层也需要开启跟随。' : '当前没有带点击交互的父对象，设置会保留。'}><input aria-label="跟随父级按钮状态" type="checkbox" disabled={!!independentInput} checked={!independentInput && (component.inheritState ?? false)} onChange={e => edit(c => { c.inheritState = e.target.checked; })} /></Field>}
    </div>;
  }
  if (section === 'parent-advanced') {
    return <div className="ui-child-objects ui-child-advanced" data-ui-structure-section="parent-advanced">
      <Field label="前后层级" hint="控制同级对象在画面中的前后遮挡，数值越大越靠前；与左侧对象列表的整理顺序分别保存。" uiProperty="layer"><NumberInput aria-label="显示层级" step={.5} value={component.layer ?? peers.findIndex(c => c.id === component.id)} onChange={event => edit(c => { c.layer = Number(event.target.value); })} /></Field>
      <Field label="父对象" hint={component.parentId ? '位置和大小以父对象为参照；改变父级会保留当前画面位置。' : '位于页面根级。'}><select aria-label="父对象" disabled={hasLayoutProblem} value={component.parentId ?? ''} onChange={e => {
        try { const change = reparentUiComponent(peers, component.id, e.target.value || undefined, project); const result: unknown = edit(c => Object.assign(c, change)); if (result === false) return; setFailure(undefined); } catch (error) { fail(error); }
      }}><option value="">页面根级</option>{component.parentId && !parent && <option value={component.parentId} disabled>父对象已不存在</option>}{ordered.filter(c => !c.objectId && !subtree.has(c.id) && (c.id === component.parentId || c.width > 0 && c.height > 0)).map(c => <option key={c.id} value={c.id}>{componentName(c)}</option>)}</select></Field>
      {hasLayoutProblem && <p className="ui-child-scope">先恢复不受支持的布局版本，再调整父子关系。</p>}
      {failure?.id === component.id && <p role="alert">{failure.message}</p>}
    </div>;
  }
  const showParent = section !== 'children', showChildren = section !== 'parent';
  const parentSummary = parent ? componentName(parent) : component.parentId ? '父对象已不存在' : '页面根级';
  const childrenSummary = `${children.length} 个子对象`;
  const content = <>
    {showParent && <><Field label="显示层级" hint="控制同级对象在画面中的前后遮挡，数值越大越靠前；与左侧对象列表的顺序分别保存。" uiProperty="layer"><NumberInput aria-label="显示层级" step={.5} value={component.layer ?? peers.findIndex(c => c.id === component.id)} onChange={event => edit(c => { c.layer = Number(event.target.value); })} /></Field>
    <Field label="父对象" hint={component.parentId ? '位置和大小以父对象为参照；改变父级会保留当前画面位置。' : '位于页面根级。'}><select aria-label="父对象" disabled={hasLayoutProblem} value={component.parentId ?? ''} onChange={e => {
      try { const change = reparentUiComponent(peers, component.id, e.target.value || undefined, project); const result: unknown = edit(c => Object.assign(c, change)); if (result === false) return; setFailure(undefined); } catch (error) { fail(error); }
    }}><option value="">页面根级</option>{component.parentId && !parent && <option value={component.parentId} disabled>父对象已不存在</option>}{ordered.filter(c => !c.objectId && !subtree.has(c.id) && (c.id === component.parentId || c.width > 0 && c.height > 0)).map(c => <option key={c.id} value={c.id}>{componentName(c)}</option>)}</select></Field>
    {parent && select && <p className="ui-child-parent"><button type="button" className="text-button" onClick={() => select(parent.id)}>编辑父对象：{componentName(parent)}</button></p>}
    {hasLayoutProblem && <p className="ui-child-scope">先恢复不受支持的布局版本，再调整父子关系。</p>}
    {component.parentId && <>
      <Field label="放置位置" hint={component.childLayer === 'background' ? '位于父级图片和文字后方，适合外框和底纹。' : '位于父级图片和文字前方，适合图标和装饰。'}><select aria-label="子对象放置位置" disabled={hasLayoutProblem} value={component.childLayer ?? 'foreground'} onChange={e => edit(c => { c.childLayer = e.target.value as 'background' | 'foreground'; })}><option value="background">父级内容后方（背景）</option><option value="foreground">父级内容前方</option></select></Field>
      {(buttonAncestor || component.inheritState !== undefined) && <Field label="跟随父级按钮状态" hint={independentInput ? '本对象有独立输入，使用自己的交互状态。' : buttonAncestor ? '跟随父对象点击交互的普通、经过、按下和选中状态。跨多层时，中间各层也需要开启跟随。' : '当前没有带点击交互的父对象，设置会保留。'}><input aria-label="跟随父级按钮状态" type="checkbox" disabled={!!independentInput} checked={!independentInput && (component.inheritState ?? false)} onChange={e => edit(c => { c.inheritState = e.target.checked; })} /></Field>}
    </>}</>}
    {failure?.id === component.id && <p role="alert">{failure.message}</p>}
    {showChildren && <>{scope && <p className="ui-child-scope">{scope}</p>}
    {children.length ? <ul aria-label="子对象列表" className="ui-child-list">{children.map(c => <li key={c.id}><button type="button" disabled={!select} onClick={() => select?.(c.id)}>{componentName(c)}</button><small>{c.childLayer === 'background' ? '背景' : '前方'}</small></li>)}</ul> : <p className="ui-child-scope">当前没有子对象。需要独立摆放图文或交互区域时，可从预设创建子对象；它有自己的布局和组件。</p>}
    <UiPropertyGroup id="structure-create" title="添加或复制对象" className="ui-child-add" searchKeywords="子图片 背景 子文字 子按钮 复制 副本">
      <div className="button-row"><button type="button" className="small-button" disabled={!canAdd} onClick={() => add('image')}>添加子图片</button><button type="button" className="small-button" disabled={!canAdd} onClick={() => add('image', true)}>添加背景子图</button><button type="button" className="small-button" disabled={!canAdd} onClick={() => add('text')}>添加子文字</button><button type="button" className="small-button" disabled={!canAdd} onClick={() => add('button')}>添加子按钮</button></div>
      {!canAdd && <p className="ui-child-action-help">{addProblem}</p>}
      <button type="button" className="small-button" disabled={local.length + subtree.size > uiComponentLimit} onClick={() => {
        try {
          let copyId: string | undefined;
          if (commit('复制对象及其子对象', draft => {
            targetList(draft);
            const source = captureUiSelection(draft, pageId, [component.id], { detach: false });
            [copyId] = pasteUiSelection(draft, source, pageId);
          }, { separate: true }) === false) return;
          if (copyId) { setFailure(undefined); select?.(copyId); }
        } catch (error) { fail(error); }
      }}>复制对象及其子对象</button>
      <p className="ui-child-action-help">{component.template ? '副本保留字号的来源，标题和点击事件可以单独修改。' : '复制对象、它的组件、子对象和事件。素材和共用蓝图仍然共用。'}</p>
    </UiPropertyGroup></>}
  </>;
  if (embedded) return <div className="ui-child-objects" data-ui-structure-section={section}>{content}</div>;
  return <UiPropertyGroup id={section === 'all' ? 'structure' : `structure-${section}`} className="ui-child-objects"
    title={section === 'parent' ? '父级与层级' : section === 'children' ? '子对象' : '父级与子对象'} icon={<Layers size={15} />}
    summary={section === 'parent' ? parentSummary : (children.length || section === 'children') ? childrenSummary : parentSummary}
    searchKeywords={section === 'parent' ? '父对象 显示层级 前景 背景 跟随父级按钮状态' : section === 'children' ? '子对象 添加 图片 文字 按钮 复制 组合' : '父对象 层级 子对象 前景 背景 按钮状态 添加 图片 文字 按钮 复制 组合'}>
    {content}
  </UiPropertyGroup>;
}
