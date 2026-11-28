import type { Project, UiComponent } from '../core/model';
import { createUiAuthorActivityReader, setUiAuthorState } from '../core/ui-author-state';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import { uiPropertyControlSourceName } from '../core/ui-property-control';
import { useUiPropertyControlField, useUiPropertyControlPreview } from './UiPropertyControl';
import type { EditUiComponent } from './editor';
import { useShowComponentSwitches } from './UiComponentSwitches';
import './ui-component-activity.css';

const activityReaders = new WeakMap<Project, WeakMap<readonly UiComponent[], ReturnType<typeof createUiAuthorActivityReader>>>();

export function uiInspectorInactiveSource(project: Project, component: UiComponent, peers: readonly UiComponent[]) {
  let pages = activityReaders.get(project);
  if (!pages) activityReaders.set(project, pages = new WeakMap());
  let read = pages.get(peers);
  if (!read) pages.set(peers, read = createUiAuthorActivityReader(project, peers));
  return read(component);
}

export function UiActiveCheckbox({ label, checked, disabled, description, onChange }: {
  label: string; checked: boolean; disabled?: boolean; description?: string; onChange: (checked: boolean) => void;
}) {
  return <input className="ui-active-checkbox" type="checkbox" aria-label={label} title={description ?? label} checked={checked} disabled={disabled}
    onClick={event => event.stopPropagation()} onKeyDown={event => {
      if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
    }} onChange={event => onChange(event.currentTarget.checked)} />;
}

export function UiComponentActiveToggle({ project, component, label, disabled, description, edit }: {
  project: Project; component: UiComponent; label: string; disabled?: boolean; description?: string; edit: EditUiComponent;
}) {
  const showSwitches = useShowComponentSwitches();
  const field = useUiPropertyControlField('active', label);
  const preview = useUiPropertyControlPreview(component);
  const source = component.propertyControls?.active;
  const sourceTitle = source ? `启用状态来自「${uiPropertyControlSourceName(project, source)}」` : undefined;
  if (!showSwitches) return null;
  return <div className="field ui-active-property" data-ui-property="active" data-ui-property-bound={field.bound || undefined}
    title={sourceTitle} tabIndex={field.bound ? field.labelTabIndex : undefined} aria-label={field.bound ? `${label}控制来源` : undefined} onContextMenu={field.onContextMenu} onKeyDown={field.onFieldKeyDown}>
    <UiActiveCheckbox label={label} checked={preview.active !== false} disabled={disabled || field.bound}
      description={sourceTitle ?? description} onChange={enabled => edit((target, draft) => {
        if (target.propertyControls?.active) return;
        if (setUiAuthorState(target, 'active', enabled) && !enabled) requireProjectFormat(draft, uiConfirmationProjectFormat);
      }, { separate: true })} />
  </div>;
}
