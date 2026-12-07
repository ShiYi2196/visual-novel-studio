import { memo, useEffect, useId, useRef, useState, isValidElement, cloneElement, type HTMLAttributes, type ReactNode, type ReactElement } from "react";
import { flushSync } from 'react-dom';
import { ChevronDown, CircleHelp, Plus, RotateCcw, Trash2 } from "lucide-react";
import { NumberInput } from './NumberInput';
import { IconButton } from './IconButton';
import { useUiPropertyControlField } from './UiPropertyControl';
import type { UiProperty } from '../core/ui-properties';
import { parameterKind, parameterKindNames, parameterSets, parameterSetFor, setParameterKind, type ParameterKind } from '../core/parameter-sets';
import { parameterSuits } from '../core/game-data';
import { AssetReferenceInput } from './AssetReferenceInput';
import './field-number.css';
import type {
  Condition,
  Project,
  Variable,
  VariableValue,
} from "../core/model";

export { IconButton } from './IconButton';
export function Field({
  label,
  labelContent,
  children,
  hint,
  layout = 'auto',
  numeric,
  trailingAction,
  uiProperty,
  onContextMenu,
  onKeyDown,
  ...targetProps
}: {
  label: string;
  labelContent?: ReactNode;
  children: ReactNode;
  hint?: string;
  /** Simple fields may share a row with their label where the inspector has room. */
  layout?: 'auto' | 'inline' | 'stacked';
  numeric?: { unit?: string };
  trailingAction?: ReactNode;
  /** The runtime property represented by this root-control field. */
  uiProperty?: UiProperty;
} & Pick<HTMLAttributes<HTMLDivElement>, 'onContextMenu' | 'onKeyDown' | 'title'>) {
  const labelId = useId();
  const propertyControl = useUiPropertyControlField(uiProperty, label);
  const toggle = !propertyControl.bound && isValidElement<{ type?: string }>(children) && children.type === 'input' && children.props.type === 'checkbox';
  const simple = propertyControl.bound || layout === 'inline' || layout === 'auto' && isValidElement<{ type?: string; multiple?: boolean; size?: number }>(children) && (
    children.type === NumberInput
    || children.type === 'input' && ['text', 'number', 'email', 'tel', 'url', 'search', 'password'].includes(children.props.type ?? 'text')
    || children.type === 'select' && !children.props.multiple && (children.props.size ?? 1) <= 1
    || !!uiProperty && children.type === 'span'
  );
  const explicitLabel = isValidElement<{ 'aria-label'?: string; 'aria-labelledby'?: string }>(children) && (children.props['aria-label'] || children.props['aria-labelledby']);
  const control = !explicitLabel && isValidElement(children) && (children.type === NumberInput || typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type))
    ? cloneElement(children as ReactElement<Record<string, unknown>>, { 'aria-labelledby': labelId }) : children;
  const ControlHost = propertyControl.bound ? 'div' : 'label';
  return (
    <div {...targetProps} className={`field${toggle ? ' field-toggle' : ''}${simple ? ' field-simple' : ''}${numeric && !propertyControl.bound ? ' field-number' : ''}${hint ? ' field-with-help' : ''}`} data-ui-property={propertyControl.enabled ? uiProperty : undefined} data-ui-property-host={propertyControl.fieldId} data-ui-property-bound={propertyControl.bound || undefined} data-ui-property-stack-open={!!propertyControl.layer || undefined} onContextMenu={propertyControl.enabled ? propertyControl.onContextMenu : onContextMenu} onKeyDown={propertyControl.enabled ? propertyControl.onFieldKeyDown : onKeyDown}>
      <ControlHost className="field-control">
        <span className="field-label" id={labelId} tabIndex={propertyControl.labelTabIndex}>{labelContent ?? label}</span>
        {propertyControl.bound ? propertyControl.replacement : control}
        {numeric?.unit && !propertyControl.bound && <small className="field-number-unit" aria-hidden="true">{numeric.unit}</small>}
      </ControlHost>
      {!propertyControl.bound && trailingAction && <span className="field-trailing-action">{trailingAction}</span>}
      {hint && <details className="field-help"><summary aria-label={`${label}说明`} title={hint}><CircleHelp size={13} aria-hidden="true" /></summary><small>{hint}</small></details>}
      {propertyControl.layer}
    </div>
  );
}
export function FieldReset({ label, onReset }: { label: string; onReset: () => void }) {
  return <button type="button" className="field-reset" title={label} aria-label={label} onClick={event => {
    const input = event.currentTarget.closest('.field')?.querySelector<HTMLInputElement>('input');
    flushSync(onReset);
    input?.focus({ preventScroll: true });
  }}><RotateCcw size={12} aria-hidden="true" /></button>;
}
export function ToolbarMenu({ label, children }: { label: string; children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (menu.current && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [open]);
  return <details ref={menu} className="toolbar-menu" onToggle={event => setOpen(event.currentTarget.open)}
    onBlur={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const element = event.currentTarget;
      if (event.key === 'Escape' && element.open) { event.preventDefault(); event.stopPropagation(); element.open = false; element.querySelector('summary')?.focus(); return; }
      if (!(event.target instanceof HTMLElement) || !event.target.closest('summary, button') || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation(); element.open = true;
      const buttons = Array.from(element.querySelectorAll<HTMLButtonElement>('.toolbar-menu-items button:enabled')).filter(button => button.getClientRects().length);
      if (!buttons.length) return;
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : event.key === 'ArrowDown' ? (index + 1) % buttons.length : index <= 0 ? buttons.length - 1 : index - 1;
      buttons[next].focus();
    }}>
    <summary className="small-button">{label}<ChevronDown size={13} aria-hidden="true" /></summary>
    <div className="toolbar-menu-items" role="group" aria-label={label} onClick={event => { if ((event.target as Element).closest('button') && menu.current) menu.current.open = false; }}>{children}</div>
  </details>;
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  );
}
/** One select for every parameter kind; changing it restarts the initial value. */
export function ParameterKindSelect({ variable, onChange, onKindChange, label = '参数类型' }: { variable: Variable; onChange?: (change: (variable: Variable) => void) => void; onKindChange?: (kind: ParameterKind) => void; label?: string }) {
  return <select aria-label={label} value={parameterKind(variable)} onChange={event => { const kind = event.target.value as ParameterKind; if (onKindChange) onKindChange(kind); else onChange?.(v => setParameterKind(v, kind)); }}>
    <optgroup label="基础">{(['number', 'boolean', 'string'] as const).map(kind => <option key={kind} value={kind}>{parameterKindNames[kind]}</option>)}</optgroup>
    <optgroup label="素材">{(['image', 'audio', 'video'] as const).map(kind => <option key={kind} value={kind}>{parameterKindNames[kind]}</option>)}</optgroup>
  </select>;
}
export function ValueInput({
  variable,
  value,
  onChange,
  label = '状态值',
  project,
}: {
  variable?: Variable;
  value: VariableValue;
  onChange: (value: VariableValue) => void;
  label?: string;
  /** Needed to pick the asset of an image, audio, or video parameter. */
  project?: Project;
}) {
  if (variable?.type === 'asset') {
    const kind = variable.assetKind ?? 'image';
    if (project) return <AssetReferenceInput preview project={project} kind={kind} label={label} value={String(value || '') || undefined} empty={'无' + parameterKindNames[kind]} onChange={next => onChange(next ?? '')} />;
  }
  const type = variable?.type === 'asset' ? 'string' : variable?.type ?? typeof value;
  if (type === "boolean")
    return (
      <select
        aria-label={label}
        value={String(value)}
        onChange={(e) => onChange(e.target.value === "true")}
      >
        <option value="true">是</option>
        <option value="false">否</option>
      </select>
    );
  return (
    <NumberInput
      aria-label={label}
      type={type === "number" ? "number" : "text"}
      value={String(value)}
      onChange={(e) =>
        onChange(type === "number" ? Number(e.target.value) : e.target.value)
      }
    />
  );
}
export function ConditionEditor({
  project,
  condition,
  onChange,
  groupBySet = false,
  readable = parameterSuits,
}: {
  project: Project;
  condition: Condition;
  onChange: (condition: Condition) => void;
  groupBySet?: boolean;
  /** Which parameters this place can read. One already chosen stays listed, so it can be seen and replaced. */
  readable?: (variable: Variable) => boolean;
}) {
  const first = project.variables.find(variable => readable(variable));
  const offered = project.variables.filter(variable => readable(variable) || condition.kind === "compare" && variable.id === condition.variableId);
  const fresh = (): Condition =>
    first
      ? {
          kind: "compare",
          variableId: first.id,
          operator: "eq",
          value: first.initial,
        }
      : { kind: "all", conditions: [] };
  return (
    <div className="condition-editor">
      <select
        aria-label="条件组合方式"
        value={condition.kind}
        onChange={(e) => {
          const kind = e.target.value as Condition["kind"];
          if (kind === "compare") onChange(fresh());
          else if (kind === "not") onChange({ kind, condition: fresh() });
          else onChange({ kind, conditions: [fresh()] });
        }}
      >
        <option value="compare" disabled={!first}>
          状态比较
        </option>
        <option value="all">全部满足</option>
        <option value="any">任一满足</option>
        <option value="not">不满足</option>
      </select>
      {condition.kind === "compare" && (
        <div className="condition-fields">
          <select
            aria-label="条件状态"
            value={condition.variableId}
            onChange={(e) => {
              const variable = project.variables.find(
                (v) => v.id === e.target.value,
              );
              onChange({
                ...condition,
                variableId: e.target.value,
                operator: "eq",
                value: variable?.initial ?? 0,
              });
            }}
          >
            <option value="" disabled>
              选择状态
            </option>
            {groupBySet ? parameterSets(project).map(set => <optgroup key={set.id} label={set.name}>{offered.filter(variable => parameterSetFor(project, variable).id === set.id).map(variable => <option key={variable.id} value={variable.id}>{variable.name}</option>)}</optgroup>) : offered.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          <select
            aria-label="比较方式"
            value={condition.operator}
            onChange={(e) =>
              onChange({
                ...condition,
                operator: e.target.value as Extract<
                  Condition,
                  { kind: "compare" }
                >["operator"],
              })
            }
          >
            <option value="eq">等于</option>
            <option value="ne">不等于</option>
            {project.variables.find((v) => v.id === condition.variableId)
              ?.type === "number" && (
              <>
                <option value="gt">大于</option>
                <option value="gte">大于或等于</option>
                <option value="lt">小于</option>
                <option value="lte">小于或等于</option>
              </>
            )}
          </select>
          <ValueInput
            project={project}
            variable={project.variables.find(
              (v) => v.id === condition.variableId,
            )}
            value={condition.value}
            onChange={(value) => onChange({ ...condition, value })}
          />
        </div>
      )}
      {(condition.kind === "all" || condition.kind === "any") && (
        <>
          {condition.conditions.map((child, i) => (
            <div className="condition-child" key={i}>
              <ConditionEditor
                project={project}
                groupBySet={groupBySet}
                readable={readable}
                condition={child}
                onChange={(changed) =>
                  onChange({
                    ...condition,
                    conditions: condition.conditions.map((c, n) =>
                      n === i ? changed : c,
                    ),
                  })
                }
              />
              <IconButton
                title="删除条件"
                onClick={() =>
                  onChange({
                    ...condition,
                    conditions: condition.conditions.filter((_, n) => n !== i),
                  })
                }
              >
                <Trash2 size={14} />
              </IconButton>
            </div>
          ))}
          <button
            className="text-button"
            disabled={!first}
            onClick={() =>
              onChange({
                ...condition,
                conditions: [...condition.conditions, fresh()],
              })
            }
          >
            <Plus size={14} />
            添加条件
          </button>
          {!first && <span className="muted">尚无状态</span>}
        </>
      )}
      {condition.kind === "not" && (
        <ConditionEditor
          project={project}
          groupBySet={groupBySet}
          readable={readable}
          condition={condition.condition}
          onChange={(next) => onChange({ kind: "not", condition: next })}
        />
      )}
    </div>
  );
}

const TargetOptions = memo(function TargetOptions({ scenes, nodes }: Pick<Project, 'scenes' | 'nodes'>) {
  const grouped = new Map<string, Project['nodes']>();
  for (const node of nodes) {
    const group = grouped.get(node.sceneId);
    if (group) group.push(node);
    else grouped.set(node.sceneId, [node]);
  }
  return <>{scenes.map(scene => <optgroup key={scene.id} label={scene.name}>
    {grouped.get(scene.id)?.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}
  </optgroup>)}</>;
}, (before, after) => before.scenes === after.scenes && (before.nodes === after.nodes || before.nodes.length === after.nodes.length
  && before.nodes.every((node, index) => node === after.nodes[index] || node.id === after.nodes[index].id && node.sceneId === after.nodes[index].sceneId && node.name === after.nodes[index].name)));

export function TargetSelect({
  project,
  value,
  onChange,
  label = "后续段落",
  empty = '未连接',
}: {
  project: Project;
  value?: string;
  onChange: (value?: string) => void;
  label?: string;
  empty?: string;
}) {
  const select = useRef<HTMLSelectElement>(null);
  const [activeProject, setActiveProject] = useState<string>();
  const deferred = project.nodes.length > 200;
  const loaded = !deferred || activeProject === project.id;
  const loadOptions = () => {
    if (!loaded) flushSync(() => setActiveProject(project.id));
  };
  useEffect(() => {
    if (activeProject && (!deferred || activeProject !== project.id)) {
      setActiveProject(undefined);
      return;
    }
    if (!deferred || activeProject !== project.id) return;
    let frame = 0;
    const release = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        const source = select.current;
        const controls = source?.getAttribute('aria-controls');
        const panel = controls ? document.getElementById(controls)?.closest('[data-editor-select-search]') : undefined;
        if (source !== document.activeElement && !panel?.contains(document.activeElement)) setActiveProject(undefined);
      });
    };
    window.addEventListener('focusin', release, true);
    window.addEventListener('focusout', release, true);
    window.addEventListener('pointerdown', release, true);
    window.addEventListener('click', release, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('focusin', release, true);
      window.removeEventListener('focusout', release, true);
      window.removeEventListener('pointerdown', release, true);
      window.removeEventListener('click', release, true);
    };
  }, [deferred, activeProject, project.id]);
  const selected = deferred && value ? project.nodes.find(node => node.id === value) : undefined;
  const selectedScene = selected && project.scenes.find(scene => scene.id === selected.sceneId);
  return (
    <select
      ref={select}
      aria-label={label}
      value={value ?? ""}
      onPointerDownCapture={loadOptions}
      onMouseDownCapture={loadOptions}
      onClickCapture={loadOptions}
      onKeyDownCapture={loadOptions}
      onFocus={loadOptions}
      onChange={(e) => onChange(e.target.value || undefined)}
    >
      <option value="">{empty}</option>
      {deferred && value && !selectedScene && <option value={value} disabled>{selected?.name ?? `缺失段落 · ${value}`}</option>}
      {loaded ? <TargetOptions scenes={project.scenes} nodes={project.nodes} />
        : selected && selectedScene ? <optgroup label={selectedScene.name}><option value={selected.id}>{selected.name}</option></optgroup> : null}
    </select>
  );
}
