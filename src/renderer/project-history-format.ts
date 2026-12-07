import type { Project, UiComponent } from '../core/model';
import { canStoreUiTemplates, iconScaleFormat, latestProjectFormat, pageAndBindingFormat, uiConfirmationProjectFormat, withAuthorWorkflowFormat } from '../core/project-format';

function changedRows<Row>(previous?: readonly Row[], next?: readonly Row[]) {
  if (previous === next || !next) return [];
  return next.filter((row, index) => row !== previous?.[index]);
}

function changedOwners<Owner extends { id: string; components: UiComponent[] }>(previous?: readonly Owner[], next?: readonly Owner[]) {
  if (previous === next || !next) return [];
  return next.flatMap((owner, index) => {
    const prior = previous?.[index];
    if (owner === prior) return [];
    return [prior && owner.id === prior.id ? { ...owner, components: changedRows(prior.components, owner.components) } : owner];
  });
}

export function withUiEditFormat(before: Project, next: Project): Project {
  const floor = Math.max(before.schemaVersion, next.schemaVersion) as Project['schemaVersion'];
  if (before === next || floor >= latestProjectFormat) return next.schemaVersion === floor ? next : { ...next, schemaVersion: floor };
  const projectKeys = new Set([...Object.keys(before), ...Object.keys(next)] as (keyof Project)[]);
  const localEdit = [...projectKeys].every(key => before[key] === next[key] || ['ui', 'blueprints', 'timelinePresets', 'scriptText', 'schemaVersion'].includes(key));
  const prior = before.ui, theme = next.ui;
  // Removing a declared legacy confirmation port can give an unchanged route an implicit port.
  const contractChanged = floor < uiConfirmationProjectFormat && prior.pageInterfaces?.['ui:messageBox'] !== theme.pageInterfaces?.['ui:messageBox'];
  let minimum: Project['schemaVersion'];
  if (localEdit && !contractChanged) {
    const changed: Partial<Project['ui']> = Object.fromEntries(Object.entries(theme).filter(([key, value]) => value !== prior[key as keyof Project['ui']]));
    const ui = { ...changed, components: changedRows(prior.components, theme.components), instances: changedOwners(prior.instances, theme.instances),
      customPages: changedOwners(prior.customPages, theme.customPages), prefabs: changedRows(prior.prefabs, theme.prefabs),
      prefabInstances: changedRows(prior.prefabInstances, theme.prefabInstances), animations: changedRows(prior.animations, theme.animations),
      animationPresets: changedRows(prior.animationPresets, theme.animationPresets), pageInterfaces: floor < uiConfirmationProjectFormat ? theme.pageInterfaces : changed.pageInterfaces };
    const content = { ui, blueprints: changedRows(before.blueprints, next.blueprints), timelinePresets: changedRows(before.timelinePresets, next.timelinePresets) };
    if (floor >= uiConfirmationProjectFormat) minimum = withAuthorWorkflowFormat({ ...content, schemaVersion: floor }).schemaVersion;
    else {
      minimum = pageAndBindingFormat({ ...content, variables: floor < 12 ? next.variables : undefined });
      if (floor < 2 && !canStoreUiTemplates({ schemaVersion: floor, ui: { ...theme, ...ui } })) minimum = Math.max(minimum, 2) as Project['schemaVersion'];
    }
  } else minimum = Math.max(pageAndBindingFormat(next), iconScaleFormat(next.exportSettings), canStoreUiTemplates(next) ? 1 : 2) as Project['schemaVersion'];
  const version = Math.max(floor, minimum) as Project['schemaVersion'];
  return version === next.schemaVersion ? next : { ...next, schemaVersion: version };
}
