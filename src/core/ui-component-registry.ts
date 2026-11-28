import type { Project, UiComponent } from './model';
import { uiComponentCatalog, type UiComponentEventDefinition } from './ui-component-catalog';
import { uiControlDefinition } from './ui-control-properties';
import { uiProperties, uiPropertyApplies, type UiProperty } from './ui-properties';
import { collectReferences, componentShape } from './project-references';

export function uiComponentEvents(project: Project, component: UiComponent): UiComponentEventDefinition[] {
  const events = [...uiComponentCatalog[component.kind].events];
  const control = uiControlDefinition(project, component);
  if (control) events.push({ id: 'value', label: '值改变时', type: 'eventValueChanged' });
  if (control?.textInput) events.push({ id: 'commit', label: '文字提交时', type: 'eventTextCommitted' });
  return events;
}

export function uiComponentContract(project: Project, component: UiComponent) {
  const definition = uiComponentCatalog[component.kind];
  const properties = (Object.keys(uiProperties) as UiProperty[]).filter(property => uiPropertyApplies(component, property, project));
  return { ...definition, properties: properties.map(id => ({ id, ...uiProperties[id] })), events: uiComponentEvents(project, component), references: collectReferences(component, componentShape) };
}
