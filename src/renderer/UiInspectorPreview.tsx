import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Pin } from 'lucide-react';
import type { Project, UiButtonState, UiComponent } from '../core/model';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { uiInspectorAppearanceStates, uiInspectorStateNames as stateNames } from '../core/ui-inspector-appearance';
import { inspectorPreviewFrame, inspectorPreviewSubtree } from '../core/ui-inspector-preview';
import type { UiPropertyControlSnapshot } from '../core/ui-property-control-snapshot';
import { uiActionAvailable } from '../core/ui-availability';
import { renderUiComponentRows, UiComponentContent, uiComponentPreviewStyle, type UiPreviewBindings } from './UiComponentVisual';
import { AuthoredPreferencePreview } from './PlayerPreferences';
import type { AssetUrl } from './StageEditor';

export interface UiInspectorPreviewScene {
  rows: readonly UiHierarchyRow[];
  snapshots: ReadonlyMap<string, UiPropertyControlSnapshot>;
  bindings: UiPreviewBindings;
}

function usePreviewPreference(name: string, fallback: boolean) {
  const key = `vns:inspector-preview:${name}`;
  const [value, setValue] = useState(() => {
    try { const saved = localStorage.getItem(key); return saved === 'true' || saved !== 'false' && fallback; } catch { return fallback; }
  });
  return [value, (next: boolean) => {
    setValue(next);
    try { localStorage.setItem(key, String(next)); } catch { return; }
  }] as const;
}

function displayedStateReason(project: Project, root: UiHierarchyRow, values: UiPropertyControlSnapshot['values'] | undefined, editing: UiButtonState) {
  if (root.state === editing) return '';
  const component = root.component;
  if (component.action && !uiActionAvailable(project.ui, component.action) && root.state === 'disabled') return '目标页面已停用';
  if (root.state === 'disabled' && values?.enabled === false || editing === 'disabled' && values?.enabled === true || root.state === 'selected' && values?.selected === true || editing === 'selected' && values?.selected === false) return '参数控制';
  if (component.disabled && root.state === 'disabled') return '控件已停用';
  if (component.parentId && (component.inheritState || root.state === 'disabled')) return '跟随父对象';
  return '画布状态';
}

function PreviewSurface({ project, frame, scene, assetUrl, state, name }: {
  project: Project; frame: ReturnType<typeof inspectorPreviewFrame>; scene: UiInspectorPreviewScene; assetUrl: AssetUrl; state: UiButtonState; name: string;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = surface.current!;
    const measure = () => setSize(previous => previous.width === element.clientWidth && previous.height === element.clientHeight ? previous : { width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(measure); observer.observe(element); measure();
    return () => observer.disconnect();
  }, []);
  const { bounds } = frame;
  const scale = Math.min(1, Math.max(0, size.width - 12) / Math.max(1, bounds.width), Math.max(0, size.height - 12) / Math.max(1, bounds.height));
  return <div ref={surface} className="ui-appearance-preview" data-ui-appearance-preview data-preview-state={state} role="img" aria-label={`${name}，${stateNames[state]}外观`}>
    {frame.rows.length ? scale > 0 && <div className="ui-inspector-preview-frame" inert style={{ width: bounds.width * scale, height: bounds.height * scale }}>
      {renderUiComponentRows(frame.rows, { project, assetUrl, scale, origin: bounds }, ({ component, state: visualState, geometry }, deferBadge) => {
        const values = scene.snapshots.get(component.id)?.values;
        return <div key={component.id} data-sample-id={component.id} data-preview-state={visualState} className={`ui-component ${component.kind}`} style={{ ...uiComponentPreviewStyle(project, component, scale, visualState, component, geometry), left: -bounds.x * scale, top: -bounds.y * scale }}>
          {component.kind === 'preference' || component.kind === 'preferenceChoice'
            ? <AuthoredPreferencePreview project={project} component={component} scale={scale} state={visualState} assetUrl={assetUrl} value={values?.numberValue ?? values?.booleanValue ?? values?.stringValue} />
            : <UiComponentContent project={project} component={component} scale={scale} state={visualState} assetUrl={assetUrl} deferBadge={deferBadge} bindings={scene.bindings} />}
        </div>;
      })}
    </div> : <span className="ui-preview-empty">当前没有可见内容</span>}
  </div>;
}

export function UiInspectorPreview({ project, component, scene, assetUrl, state, onStateChange }: {
  project: Project; component: UiComponent; scene: UiInspectorPreviewScene; assetUrl: AssetUrl; state: UiButtonState; onStateChange: (state: UiButtonState) => void;
}) {
  const [pinned, setPinned] = usePreviewPreference('pinned', false), [showChildren, setShowChildren] = usePreviewPreference('whole', true);
  const [expanded, setExpanded] = useState(true);
  const panel = useRef<HTMLElement>(null), bodyId = useId();
  const subtree = useMemo(() => inspectorPreviewSubtree(scene.rows, component.id), [scene.rows, component.id]);
  const root = subtree.find(row => row.component.id === component.id);
  const frame = useMemo(() => expanded ? inspectorPreviewFrame(subtree, component.id, showChildren) : undefined, [subtree, component.id, showChildren, expanded]);
  const states = useMemo(() => {
    const supported = new Set(subtree.flatMap(row => uiInspectorAppearanceStates(project, row.component)));
    return (Object.keys(stateNames) as UiButtonState[]).filter(key => supported.has(key));
  }, [subtree, project]);
  const active = states.includes(state) ? state : 'idle';
  const actual = root?.state ?? active;
  const reason = states.length > 1 && root ? displayedStateReason(project, root, scene.snapshots.get(component.id)?.values, active) : '';
  useLayoutEffect(() => {
    const element = panel.current, scroll = element?.closest<HTMLElement>('.inspector-scroll');
    if (!element || !scroll || !pinned) return;
    const measure = () => {
      scroll.style.setProperty('--ui-preview-height', `${element.offsetHeight}px`);
      element.style.setProperty('--ui-preview-stage-height', `${Math.max(32, Math.min(90, scroll.clientHeight * .22 - 22))}px`);
    };
    let focusFrame = 0;
    const revealFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || element.contains(target) || !(element.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) || target.closest(':popover-open,dialog[open]')) return;
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => {
        if (target !== document.activeElement || !target.isConnected) return;
        const overlap = element.getBoundingClientRect().bottom + 4 - target.getBoundingClientRect().top;
        if (overlap > 0) scroll.scrollBy({ top: -overlap, behavior: 'instant' });
      });
    };
    const observer = new ResizeObserver(measure); observer.observe(element); observer.observe(scroll); measure();
    scroll.addEventListener('focusin', revealFocus);
    return () => { cancelAnimationFrame(focusFrame); scroll.removeEventListener('focusin', revealFocus); observer.disconnect(); scroll.style.removeProperty('--ui-preview-height'); element.style.removeProperty('--ui-preview-stage-height'); };
  }, [pinned]);
  return <section ref={panel} className="ui-inspector-preview" aria-label="控件预览" data-pinned={pinned}>
    <div className="ui-inspector-preview-tools">
      <button type="button" className="text-button" aria-expanded={expanded} aria-controls={bodyId} onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}控件预览</button>
      {subtree.some(row => row.component.id !== component.id && row.component.objectId !== component.id) && <label className="ui-preview-children" title="在预览中显示所选控件的子对象"><input type="checkbox" checked={showChildren} onChange={event => setShowChildren(event.target.checked)} />显示子对象</label>}
      {states.length > 1 && <select aria-label="外观预览状态" title="编辑与预览的状态" value={active} onChange={event => onStateChange(event.target.value as UiButtonState)}>{states.map(key => <option value={key} key={key}>{stateNames[key]}</option>)}</select>}
      <button type="button" className="icon-button ui-preview-pin" aria-label="固定预览" aria-pressed={pinned} title={pinned ? '取消固定预览' : '滚动属性时固定预览'} onClick={() => setPinned(!pinned)}><Pin size={15} /></button>
    </div>
    <div id={bodyId} hidden={!expanded}>
      {frame && <PreviewSurface project={project} frame={frame} scene={scene} assetUrl={assetUrl} state={actual} name={component.name || '当前控件'} />}
      {!!frame?.omitted && <small className="ui-preview-note">{frame.omitted} 个媒体或专用部件仅在画布显示</small>}
    </div>
    {reason && <small className="ui-preview-note" role="status">当前显示：{stateNames[actual]}（{reason}）</small>}
  </section>;
}
