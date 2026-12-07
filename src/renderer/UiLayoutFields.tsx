import { useEffect, useId, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Project, UiComponent, UiTransformInput, VariableValue } from '../core/model';
import { recoverUiLayout, resolveUiLayout, uiLayoutProblem, uiLayoutValues } from '../core/ui-layout';
import { applyUiDesignProperty, readUiDesignProperty, resetUiDesignProperty } from '../core/ui-design-properties';
import { uiProperties } from '../core/ui-properties';
import { uiPageInterface, uiPageInterfaceKnown } from '../core/ui-page-interface';
import { uiPropertyControlDesignSnapshot } from '../core/ui-property-control-snapshot';
import { uiTransformInputProblem, uiTransformInputStack } from '../core/ui-transform-input';
import { applyUiAnchorPreset, hasUiInspectorLayoutValue, uiAnchorPresets, uiInspectorChildScope, uiInspectorContainerProperties, uiInspectorLayoutContext, uiInspectorPaddingProperties, uiInspectorTransformProperties, type UiInspectorLayoutProperty } from '../core/ui-inspector-layout';
import { Field, FieldReset } from './components';
import { NumberInput } from './NumberInput';
import { componentName } from './UiNames';
import { UiPropertyGroup } from './UiPropertyGroup';
import { ParameterContextMenu } from './ParameterContextMenu';
import { useUiInspectorGroupActive } from './UiInspectorContext';
import { UiLayoutTransformSource } from './UiLayoutTransformSource';
import { useUiLayoutTransformApply } from './UiPropertyControl';
import { uiValueSourceCommand, uiValueStackSourceLabel } from './UiValueSourceEditor';
import './ui-confirmation-inputs.css';

type LayoutProps = {
  project: Project; component: UiComponent; components: UiComponent[];
  edit: (change: (component: UiComponent) => void, options?: { separate?: boolean }) => void;
  select?: (id: string) => void;
  /** Object transforms belong to the common area; the container edits its children. */
  section?: 'all' | 'object' | 'children' | 'arrange' | 'scroll';
  compact?: boolean;
  advancedExtra?: ReactNode;
};
const labels: Record<UiInspectorLayoutProperty, string> = {
  anchorX: '位置参照点 X', anchorY: '位置参照点 Y', pivotX: '定位基点 X', pivotY: '定位基点 Y', layoutRotation: '旋转', scaleX: '横向缩放', scaleY: '纵向缩放',
  layoutFlow: '排列方式', layoutOrder: '队列位置', childGap: '子对象间距', paddingLeft: '左侧', paddingRight: '右侧', paddingTop: '上方', paddingBottom: '下方',
  clipChildren: '裁剪超出部分', scrollMode: '滚动方向', scrollX: '横向初始位置', scrollY: '纵向初始位置',
};
const precise = new Set<UiInspectorLayoutProperty>(['anchorX', 'anchorY', 'pivotX', 'pivotY', 'scaleX', 'scaleY']);
const layoutHints: Partial<Record<UiInspectorLayoutProperty, string>> = {
  anchorX: '父内容区中的横向参照点：0 为左侧、0.5 为中央、1 为右侧；X 是相对此点的偏移。根级相对画面。',
  anchorY: '父内容区中的纵向参照点：0 为上方、0.5 为中央、1 为下方；Y 是相对此点的偏移。根级相对画面。',
  pivotX: '自身的横向定位基点：0 为左侧、0.5 为中央、1 为右侧。定位、旋转和缩放围绕此点进行。',
  pivotY: '自身的纵向定位基点：0 为上方、0.5 为中央、1 为下方。定位、旋转和缩放围绕此点进行。',
  scaleY: '负值镜像；0 不可见且不可命中。先缩放再旋转，不改变排列槽位。',
  scrollX: '保存初始滚动位置（像素）。实际显示会按内容边界限制；关闭横向滚动时保留设置，横向有效位置为 0。',
  scrollY: '保存初始滚动位置（像素）。实际显示会按内容边界限制；关闭纵向滚动时保留设置，纵向有效位置为 0。',
};

function transformInputOptions(project: Project, pageId: string) {
  const definition = uiPageInterface(project, pageId);
  return uiPageInterfaceKnown(definition) ? definition?.inputs.filter(parameter => parameter.dataType === 'uiTransform') ?? [] : [];
}

function UiLayoutTransformStack({ id, request, close, ...source }: ComponentProps<typeof UiLayoutTransformSource> & { id: string; request: number; close: () => void }) {
  const host = useRef<HTMLDivElement>(null), active = useUiInspectorGroupActive();
  useEffect(() => {
    if (!active) return;
    const frame = requestAnimationFrame(() => host.current?.querySelector<HTMLElement>('[data-ui-value-base]')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [active, request]);
  return <div id={id} ref={host} className="ui-property-stack-layer" data-ui-transform-stack onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    event.preventDefault(); event.stopPropagation(); close();
  }}>
    <UiLayoutTransformSource {...source} />
    <button type="button" className="text-button ui-property-stack-close" onClick={close}>收起</button>
  </div>;
}

export function UiLayoutTransformLink({ project, component, pageId, disabled = false, groupProps, children }: {
  project: Project; component: UiComponent; pageId: string; disabled?: boolean;
  groupProps: Omit<ComponentProps<typeof UiPropertyGroup>, 'children'>; children: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null), editorId = useId();
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: HTMLElement; owner: string }>();
  const [editor, setEditor] = useState<{ anchor: HTMLElement; owner: string; request: number }>();
  const [failure, setFailure] = useState<{ owner: string; message: string }>();
  const owner = JSON.stringify([project.id, project.ui.activeInstanceId, pageId, component.id]);
  const applyBinding = useUiLayoutTransformApply(component);
  const currentOwner = useRef(owner); currentOwner.current = owner;
  useEffect(() => { setMenu(undefined); setEditor(undefined); setFailure(undefined); }, [owner, disabled]);
  if (!component.objectRoot) return <UiPropertyGroup {...groupProps}>{children}</UiPropertyGroup>;
  const parameters = transformInputOptions(project, pageId);
  const binding = component.transformInput;
  const problem = binding && uiTransformInputProblem(project, pageId, binding, component);
  const sourceLabel = !binding ? undefined : problem ? '界面变换关联已失效' : uiValueStackSourceLabel(project, uiTransformInputStack(binding), parameters.map(parameter => ({
    atom: { kind: 'pageInput', pageId, parameterId: parameter.id }, label: parameter.name, type: 'uiTransform',
  })));
  const modifierCount = binding?.stack?.modifiers?.length ?? 0;
  const activeEditor = !disabled && editor?.owner === owner ? editor : undefined;
  const expanded = !!activeEditor;
  const summaryElement = () => host.current?.querySelector<HTMLElement>(':scope > details > summary');
  const canWrite = !disabled && !!applyBinding;
  const update = (next?: UiTransformInput) => canWrite ? applyBinding?.(next) ?? false : false;
  const quick = (next?: UiTransformInput) => {
    try { if (update(next)) setFailure(undefined); }
    catch (error) { setFailure({ owner, message: error instanceof Error ? error.message : String(error) }); }
  };
  const restoreFocus = (anchor?: HTMLElement) => {
    requestAnimationFrame(() => {
      if (currentOwner.current !== owner || document.activeElement !== document.body) return;
      const target = anchor?.isConnected && !anchor.matches(':disabled') && anchor.getClientRects().length ? anchor : summaryElement();
      target?.focus({ preventScroll: true });
    });
  };
  const openEditor = (anchor: HTMLElement) => {
    if (!canWrite) return;
    setFailure(undefined);
    setEditor(previous => ({ owner, anchor, request: (previous?.request ?? 0) + 1 }));
  };
  const closeEditor = () => {
    setEditor(undefined);
    restoreFocus(editor?.anchor);
  };
  const openAt = (anchor: HTMLElement, position?: { x: number; y: number }) => {
    if (!canWrite) return;
    const rect = anchor.getBoundingClientRect();
    setMenu({ owner, anchor, x: position?.x ?? rect.left, y: position?.y ?? rect.bottom });
  };
  const open = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => {
    const target = event.target, card = event.currentTarget.firstElementChild;
    if (disabled || event.defaultPrevented || !(target instanceof Element) || !card?.contains(target) || target.closest('details') !== card) return;
    if (target.closest('[data-ui-transform-stack], .field, .ui-design-color-field, .field-help, a, label, input, select, textarea, button:not(.ui-property-source-badge), [role="button"], [contenteditable="true"]')) return;
    const anchor = target.closest<HTMLElement>('.ui-property-source-badge, .ui-transform-link-source') ?? summaryElement();
    if (!anchor) return;
    event.preventDefault(); event.stopPropagation();
    openAt(anchor, 'clientX' in event ? { x: event.clientX, y: event.clientY } : undefined);
  };
  const closeMenu = () => {
    setMenu(undefined);
    if (document.activeElement?.closest('[role="menu"]')) restoreFocus(menu?.anchor);
  };
  return <div ref={host} className="ui-transform-link" data-ui-transform-link onContextMenu={open} onKeyDown={event => {
    if (!event.nativeEvent.isComposing && event.keyCode !== 229 && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) open(event);
  }}>
    <UiPropertyGroup {...groupProps} revealOn={activeEditor ? `${editorId}/${activeEditor.request}` : groupProps.revealOn} summary={sourceLabel ? [sourceLabel, groupProps.summary].filter(Boolean).join(' · ') : groupProps.summary}>
      {binding && <span className="ui-transform-link-source ui-property-control-value" role="note" aria-label="界面变换来源" tabIndex={disabled ? undefined : -1} title={problem ?? '整卡来源；单项属性关联优先'}>
        <button type="button" className="ui-property-source-badge" data-ui-transform-source-badge aria-label="设置界面变换来源" aria-expanded={expanded} aria-controls={expanded ? editorId : undefined}
          disabled={!canWrite} onClick={event => { if (expanded) closeEditor(); else openEditor(event.currentTarget); }}><span>{sourceLabel}</span>{modifierCount > 0 && <small>＋{modifierCount}</small>}</button>
      </span>}
      {activeEditor && <UiLayoutTransformStack {...{ project, component, pageId }} id={editorId} request={activeEditor.request} close={closeEditor} apply={update} />}
      {failure?.owner === owner && <p className="ui-value-source-problem" role="status">{failure.message}</p>}
      {children}
    </UiPropertyGroup>
    {!disabled && menu?.owner === owner && <ParameterContextMenu x={menu.x} y={menu.y} label="界面变换关联菜单" close={closeMenu} actions={[
      { label: uiValueSourceCommand, run: () => openEditor(menu.anchor) },
      ...(!binding?.stack ? parameters.map(parameter => ({ label: `${binding ? '更换界面变换来源' : '关联界面变换'}：${parameter.name}`, disabled: binding?.pageId === pageId && parameter.id === binding.parameterId, run: () => quick({ pageId, parameterId: parameter.id }) })) : []),
      ...(binding ? [{ label: '解除界面变换关联', separator: true, run: () => quick() }] : []),
    ]} />}
  </div>;
}

export function UiAnchorPresetGrid({ project, component, edit }: {
  project: Project; component: UiComponent;
  edit: (change: (component: UiComponent) => void, options?: { separate?: boolean }) => void;
}) {
  const [note, setNote] = useState<{ id: string; text: string }>();
  const layout = uiLayoutValues(component);
  const problem = uiLayoutProblem(component);
  const anchorLocked = !!(component.propertyControls?.anchorX || component.propertyControls?.anchorY);
  const disabled = !!problem || anchorLocked;
  const matched = uiAnchorPresets.find(preset => Math.abs(preset.x - layout.anchorX) < 1e-4 && Math.abs(preset.y - layout.anchorY) < 1e-4);
  const choose = (anchorX: number, anchorY: number) => {
    if (disabled) return;
    let outcomeNote = '';
    edit(target => {
      const result = applyUiAnchorPreset(project, target, anchorX, anchorY);
      if (result.reason) outcomeNote = result.reason;
      else if (result.skippedAxes.length) {
        const axisText = result.skippedAxes.map(axis => axis === 'x' ? 'X' : 'Y').join('、');
        outcomeNote = `${axisText} 已关联参数，仅切换了位置参照点。`;
      }
    }, { separate: true });
    setNote(outcomeNote ? { id: component.id, text: outcomeNote } : undefined);
  };
  return <div className="ui-anchor-preset" data-ui-anchor-preset>
    <div className="ui-anchor-grid" role="group" aria-label="位置参照预设">
      {uiAnchorPresets.map(preset => {
        const active = !!matched && matched.x === preset.x && matched.y === preset.y;
        return <button key={preset.label} type="button" className={`ui-anchor-cell${active ? ' active' : ''}`}
          aria-label={`位置参照：${preset.label}`} aria-pressed={active} disabled={disabled}
          title={anchorLocked ? '位置参照点已关联参数' : `${preset.label} (${preset.x}, ${preset.y})`}
          onClick={() => choose(preset.x, preset.y)}><span aria-hidden="true" /></button>;
      })}
    </div>
    {note?.id === component.id && <small className="ui-anchor-note" role="status">{note.text}</small>}
  </div>;
}

function UiLayoutPropertyField({ project, component, property, change, reset, compact }: {
  project: Project; component: UiComponent; property: UiInspectorLayoutProperty;
  compact?: boolean;
  change: (property: UiInspectorLayoutProperty, value: VariableValue) => void; reset: (properties: readonly UiInspectorLayoutProperty[]) => void;
}) {
  const info = uiProperties[property], state = readUiDesignProperty(project, component, property);
  const unit = info.unit === '画面像素' ? 'px' : property === 'layoutRotation' ? '°' : property.startsWith('scale') ? '倍' : '';
  const hint = layoutHints[property] ?? info.description;
  const numeric = !info.options && info.type === 'number';
  const canReset = state.canReset && !component.propertyControls?.[property];
  const input = info.options
    ? <select aria-label={info.name} value={String(state.value)} onChange={event => change(property, event.target.value)}>{Object.entries(info.options).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>
    : info.type === 'boolean'
      ? <input aria-label={info.name} type="checkbox" checked={Boolean(state.value)} onChange={event => change(property, event.target.checked)} />
      : <NumberInput aria-label={info.name} min={info.min} max={info.max} step={precise.has(property) ? .01 : 1} value={Number(state.value)} onChange={event => change(property, Number(event.target.value))} />;
  return <div className={`ui-layout-property-field${info.options || info.type === 'boolean' || property === 'layoutRotation' || property === 'layoutOrder' ? ' ui-layout-wide' : ''}${info.type === 'boolean' ? ' ui-layout-toggle' : ''}`} title={state.source} data-ui-layout-property={property}>
    <Field label={compact && property === 'scaleX' ? '缩放 X' : compact && property === 'scaleY' ? '缩放 Y' : labels[property]} hint={compact ? undefined : hint} title={compact ? hint : undefined} uiProperty={property} numeric={numeric ? { unit } : undefined}
      trailingAction={numeric && canReset ? <FieldReset label={`恢复${info.name}默认值`} onReset={() => reset([property])} /> : undefined}>{input}</Field>
    {!numeric && canReset && <button type="button" className="text-button ui-layout-reset" title={`恢复${labels[property]}默认值`} aria-label={`恢复${info.name}默认值`} onClick={() => reset([property])}><RotateCcw size={13} /></button>}
  </div>;
}

function UiLayoutScrollReadout({ project, component, components }: Pick<LayoutProps, 'project' | 'component' | 'components'>) {
  const active = useUiInspectorGroupActive();
  const geometry = useMemo(() => {
    if (!active) return;
    const snapshots = components.map(item => uiPropertyControlDesignSnapshot(project, item));
    const hidden = new Set(snapshots.filter(snapshot => snapshot.values.visible === false).map(snapshot => snapshot.component.id));
    return resolveUiLayout(snapshots.map(snapshot => snapshot.component), project, item => !hidden.has(item.id)).get(component.id);
  }, [active, components, project, component.id]);
  if (!geometry) return null;
  return <output className="ui-layout-output" aria-label="容器设计滚动范围">
    横向 {geometry.scrollMinimumX.toFixed(1)}～{geometry.scrollMaximumX.toFixed(1)} px<br />
    纵向 {geometry.scrollMinimumY.toFixed(1)}～{geometry.scrollMaximumY.toFixed(1)} px<br />
    有效位置 {geometry.scrollX.toFixed(1)}, {geometry.scrollY.toFixed(1)} px<br />
    内容 {geometry.contentWidth.toFixed(1)} × {geometry.contentHeight.toFixed(1)} px
  </output>;
}

/** Keep object coordinates and child arrangement in separate common-property groups. */
export function UiLayoutFields({ project, component, components, edit, select, section = 'all', compact = false, advancedExtra }: LayoutProps) {
  const [failure, setFailure] = useState<{ id: string; message: string }>(), [configureId, setConfigureId] = useState<string>();
  const context = uiInspectorLayoutContext(component, components), { parent, layout, parentLayout } = context;
  const problem = uiLayoutProblem(component), scope = uiInspectorChildScope(component);
  const apply = (change: (target: UiComponent) => void, separate = false) => {
    try { edit(change, { separate }); setFailure(undefined); } catch (error) { setFailure({ id: component.id, message: error instanceof Error ? error.message : String(error) }); }
  };
  const change = (property: UiInspectorLayoutProperty, value: VariableValue) => apply(target => { applyUiDesignProperty(project, target, property, value); });
  const reset = (properties: readonly UiInspectorLayoutProperty[]) => apply(target => { for (const property of properties) if (!target.propertyControls?.[property]) resetUiDesignProperty(target, property); }, true);
  const fields = (properties: readonly UiInspectorLayoutProperty[], quick = false) => <div className="ui-layout-property-grid">{properties.map(property => <UiLayoutPropertyField key={property} project={project} component={component} property={property} change={change} reset={reset} compact={quick} />)}</div>;
  const resetButton = (properties: readonly UiInspectorLayoutProperty[], label: string) => properties.some(property => !component.propertyControls?.[property] && hasUiInspectorLayoutValue(component, property)) && <button type="button" className="text-button ui-layout-group-reset" title={properties.some(property => component.propertyControls?.[property]) ? '只恢复未关联项；已关联项的原设计默认值保留。' : undefined} onClick={() => reset(properties)}>{label}</button>;
  const showObject = section === 'all' || section === 'object';
  const showArrange = section === 'arrange';
  const showScroll = section === 'scroll';
  const showChildren = section === 'all' || section === 'children';
  if (showArrange) {
    if (problem) return <p role="alert" className="ui-layout-problem">{problem}</p>;
    return <div className="ui-layout-fields" data-ui-layout-section="arrange">
      {failure?.id === component.id && <p role="alert" className="ui-layout-problem">{failure.message}</p>}
      {fields(context.showGap ? ['layoutFlow', 'childGap'] : ['layoutFlow'])}
      {context.showGap && layout.flow === 'absolute' && <p className="ui-layout-note">子对象间距已保留，切换为横向或纵向排列后生效。</p>}
      <UiPropertyGroup id="layout-padding" title="内边距" summary={`左 ${layout.paddingLeft} · 上 ${layout.paddingTop} · 右 ${layout.paddingRight} · 下 ${layout.paddingBottom}`} searchKeywords="左侧 上方 右侧 下方 padding 内容区">
        {fields(uiInspectorPaddingProperties)}
      </UiPropertyGroup>
      {resetButton(['layoutFlow', 'childGap', ...uiInspectorPaddingProperties], '恢复排列默认值')}
    </div>;
  }
  if (showScroll) {
    if (problem) return <p role="alert" className="ui-layout-problem">{problem}</p>;
    return <div className="ui-layout-fields" data-ui-layout-section="scroll">
      {failure?.id === component.id && <p role="alert" className="ui-layout-problem">{failure.message}</p>}
      {fields(['scrollMode', 'clipChildren'])}
      {layout.scroll !== 'none' && !layout.clip && <p className="ui-layout-note">启用滚动时会自动裁剪；上方开关决定关闭滚动后是否仍裁剪。</p>}
      {(context.showScrollX || context.showScrollY) && fields([...(context.showScrollX ? ['scrollX' as const] : []), ...(context.showScrollY ? ['scrollY' as const] : [])])}
      {(context.showScrollX && !context.scrollXEnabled || context.showScrollY && !context.scrollYEnabled) && <p className="ui-layout-note">未开启方向的初始位置已保留，当前有效位置为 0。</p>}
      {(layout.scroll !== 'none' || context.showScrollX || context.showScrollY) && <UiPropertyGroup id="layout-scroll-range" title="查看滚动范围" searchKeywords="有效位置 内容宽度 高度 范围 上限 下限">
        <UiLayoutScrollReadout project={project} component={component} components={components} />
      </UiPropertyGroup>}
      {resetButton(['clipChildren', 'scrollMode', 'scrollX', 'scrollY'], '恢复裁剪与滚动默认值')}
    </div>;
  }
  return <div className="ui-layout-fields" data-ui-layout-section={section}>
    {showObject && !compact && <><p className="ui-layout-context">
      {parent ? <>父对象：{select ? <button type="button" className="text-button" onClick={() => select(parent.id)}>{componentName(parent)}</button> : componentName(parent)}。<br />
        {context.background ? '背景子对象相对父对象外框定位，不参与前景排列和滚动。' : context.arranged ? `${parentLayout?.flow === 'horizontal' ? '横向' : '纵向'}排列：X/Y 为排列中的附加偏移；宽高按父内容区比例计算。` : '自由布局：位置和宽高均以父内容区为参照。'}
      </> : component.parentId ? '父对象已不存在，请在“父对象”中重新选择。' : '页面根级：位置和宽高以画面为参照。'}
    </p>
    {parent && uiLayoutProblem(parent) && <p className="ui-layout-note">父对象的布局版本暂不支持，当前按默认布局显示；可选中父对象恢复。</p>}</>}
    {showObject && compact && parent && uiLayoutProblem(parent) && <p className="ui-layout-note">父对象的布局版本暂不支持，当前按默认布局显示；可选中父对象恢复。</p>}
    {showObject && compact && component.parentId && !parent && <p className="ui-layout-note">原父对象已不存在，请在下方「参照点与层级」中重新选择。</p>}
    {failure?.id === component.id && <p role="alert" className="ui-layout-problem">{failure.message}</p>}
    {problem ? <div role="alert" className="ui-layout-problem"><p>{problem}</p>{showObject ? <button type="button" className="small-button" onClick={() => apply(target => { target.layout = recoverUiLayout(target); }, true)}>保留原数据并恢复默认布局</button> : <p>请在通用属性的“位置与大小”中恢复布局，再调整子对象。</p>}</div> : <>
      {showObject && <>{context.showOrder && <>{fields(['layoutOrder'])}{!context.arranged && <p className="ui-layout-note">排列顺序已保留，仅在父对象采用横向或纵向排列且本对象位于前景时影响位置。</p>}</>}
      {compact && <div className="ui-layout-quick-transform">{fields(['layoutRotation', 'scaleX', 'scaleY'], true)}</div>}
      <UiPropertyGroup id="layout-transform" title={compact ? '参照点与层级' : '更多布局'} summary={compact ? undefined : `${layout.rotation}° · ${layout.scaleX} × ${layout.scaleY}`} searchKeywords={`锚点 轴心 位置参照点 定位基点 前后层级 显示层级 父对象 anchor pivot${compact ? '' : ' 旋转 缩放 镜像 rotation scale'}`}>
        {fields(compact ? ['anchorX', 'anchorY', 'pivotX', 'pivotY'] : uiInspectorTransformProperties)}
        {resetButton(uiInspectorTransformProperties, '恢复默认变换')}
        {advancedExtra}
      </UiPropertyGroup></>}
      {showChildren && (section === 'children' || context.container || configureId === component.id ? <UiPropertyGroup id="layout-children" title="子对象布局" summary={uiProperties.layoutFlow.options?.[layout.flow]} defaultOpen={section === 'children'} revealOn={configureId === component.id ? component.id : undefined} searchKeywords="容器 前景 排列 自由布局 横向 纵向 间距 内边距 裁剪 滚动">
        {section === 'all' && scope && <p className="ui-layout-note">{scope}</p>}
        {!context.children.length && <p className="ui-layout-note">当前没有子对象。添加后会使用这里的布局设置。</p>}
        {fields(context.showGap ? ['layoutFlow', 'childGap'] : ['layoutFlow'])}
        {context.showGap && layout.flow === 'absolute' && <p className="ui-layout-note">子对象间距已保留，切换为横向或纵向排列后生效。</p>}
        <UiPropertyGroup id="layout-padding" title="内边距" summary={`左 ${layout.paddingLeft} · 上 ${layout.paddingTop} · 右 ${layout.paddingRight} · 下 ${layout.paddingBottom}`} searchKeywords="左侧 上方 右侧 下方 padding 内容区">
          {fields(uiInspectorPaddingProperties)}
        </UiPropertyGroup>
        <UiPropertyGroup id="layout-scroll" title="裁剪与滚动" summary={layout.scroll === 'none' ? layout.clip ? '裁剪超出部分' : '不裁剪、不滚动' : uiProperties.scrollMode.options?.[layout.scroll]} searchKeywords="裁剪 滚动 横向 纵向 位置 范围 内容 clip scroll" defaultOpen={layout.scroll !== 'none'}>
          {fields(['scrollMode', 'clipChildren'])}
          {layout.scroll !== 'none' && !layout.clip && <p className="ui-layout-note">启用滚动时会自动裁剪；上方开关决定关闭滚动后是否仍裁剪。</p>}
          {(context.showScrollX || context.showScrollY) && fields([...(context.showScrollX ? ['scrollX' as const] : []), ...(context.showScrollY ? ['scrollY' as const] : [])])}
          {(context.showScrollX && !context.scrollXEnabled || context.showScrollY && !context.scrollYEnabled) && <p className="ui-layout-note">未开启方向的初始位置已保留，当前有效位置为 0。</p>}
          {(layout.scroll !== 'none' || context.showScrollX || context.showScrollY) && <UiPropertyGroup id="layout-scroll-range" title="查看滚动范围" searchKeywords="有效位置 内容宽度 高度 范围 上限 下限">
            <UiLayoutScrollReadout project={project} component={component} components={components} />
          </UiPropertyGroup>}
        </UiPropertyGroup>
        {resetButton(uiInspectorContainerProperties, '恢复子对象布局默认值')}
      </UiPropertyGroup> : <button type="button" className="text-button" onClick={() => setConfigureId(component.id)}>设置子对象布局…</button>)}
      {showObject && component.layout?.recovery && <p className="ui-layout-note">恢复前的布局数据已保留在工程中。</p>}
    </>}
  </div>;
}
