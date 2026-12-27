import type { Project, UiComponent } from './model';
import { uiComponentCatalog, type UiComponentEventDefinition } from './ui-component-catalog';
import { uiControlDefinition } from './ui-control-properties';
import { uiProperties, uiPropertyApplies, type UiProperty } from './ui-properties';
import { collectReferences, componentShape } from './project-references';
import { uiBuiltinAdapter, uiBuiltinDescription, uiBuiltinFieldProblem, uiBuiltinPropertyField, uiBuiltinReferenceFields } from './ui-builtin-components';

export function uiComponentEvents(project: Project, component: UiComponent): UiComponentEventDefinition[] {
  const events = [...uiBuiltinAdapter(component.kind).events];
  const control = uiControlDefinition(project, component);
  if (control) events.push({ id: 'value', label: '值改变时', type: 'eventValueChanged' });
  if (control?.textInput) events.push({ id: 'commit', label: '文字提交时', type: 'eventTextCommitted' });
  return events;
}

export function uiComponentContract(project: Project, component: UiComponent, pageComponents?: readonly UiComponent[]) {
  const definition = uiComponentCatalog[component.kind];
  const properties = (Object.keys(uiProperties) as UiProperty[]).filter(property => uiPropertyApplies(component, property, project));
  const builtin = uiBuiltinAdapter(component.kind);
  const fields = Object.fromEntries(properties.map(id => [id, builtin.fields[id] ?? uiBuiltinPropertyField(id)]));
  const mountedBuiltins = (component.scriptBehaviors ?? []).flatMap(behavior => {
    if (!behavior.builtin) return [];
    return [{
      id: behavior.id, type: behavior.builtin.type, description: uiBuiltinDescription(behavior.builtin.type), references: uiBuiltinReferenceFields(behavior.builtin),
      problem: uiBuiltinFieldProblem(project, component, behavior.builtin, pageComponents),
    }];
  });
  return {
    ...definition,
    type: builtin.type,
    version: builtin.version,
    description: builtin,
    allowedPages: builtin.allowedPages,
    editorRenderRoute: builtin.editor.route,
    playerRenderRoute: builtin.player.route,
    minimumProjectFormat: builtin.minimumProjectFormat,
    builtin,
    properties: properties.map(id => ({ id, ...uiProperties[id], field: fields[id] })),
    fields,
    events: uiComponentEvents(project, component),
    references: collectReferences(component, componentShape),
    mountedBuiltins,
  };
}
