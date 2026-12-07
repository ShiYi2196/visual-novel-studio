import { authoringItem, AuthoringIndexCache, noUiComponents } from './authoring-index';
import type { Project, UiComponent } from './model';
import { playerPreferences } from './preferences';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiControllerPageOutput } from './ui-controller-page-ports';
import { hasUiBehaviorRoutes } from './ui-behavior-routes';

const uiEventIndex = new AuthoringIndexCache();

function inputEventIndex(project: Project, scope?: unknown) {
 const instanceId = typeof scope === 'string' && scope ? scope === 'base' ? undefined : scope : project.ui.activeInstanceId;
 return uiEventIndex.ui({ ui: instanceId === project.ui.activeInstanceId ? project.ui : { ...project.ui, activeInstanceId: instanceId } });
}

export function projectUiInputEventComponents(project: Project, components: readonly UiComponent[]): readonly UiComponent[] {
 return (components.some(component => component.controller?.routes.some(route => route.kind === 'input' || route.kind === 'preference' || route.kind === 'pageOutput')) || hasUiBehaviorRoutes(project, components))
  ? resolveUiControllerPage(project, components, undefined, { deferActive: true }).components : components;
}

export function uiInputEventComponents(project: Project, pageId?: string, scope?: unknown): readonly UiComponent[] {
 const index = inputEventIndex(project, scope);
 if (pageId) return projectUiInputEventComponents(project, index.byPage.get(pageId) ?? noUiComponents);
 return [...index.byPage.values()].flatMap(page => projectUiInputEventComponents(project, page));
}

export function uiInputEventComponent(project: Project, componentId: unknown, pageId?: string, scope?: unknown): UiComponent | undefined {
 const index = inputEventIndex(project, scope);
 const component = pageId ? index.byPage.get(pageId)?.find(item => item.id === componentId) : authoringItem(index.byId, componentId);
 if (!component) return !pageId && !scope ? authoringItem(index.declaredById, componentId) : undefined;
 if (!['preference', 'preferenceChoice'].includes(component.kind) || component.parameterId || component.preference) return component;
 const owner = pageId ?? (component.page === 'custom' ? index.customPageByComponentId.get(component.id)?.id : `ui:${component.page}`);
 const page = owner && index.byPage.get(owner);
 return page ? projectUiInputEventComponents(project, page).find(item => item.id === component.id) : component;
}

/** Values come from the bound setting; a control event is emitted only for user input. */
export function uiControlValueType(project: Project, component?: UiComponent) {
 if(!component||!['preference','preferenceChoice'].includes(component.kind))return;
 const output = uiControllerPageOutput(component); if (output) return output.type;
 if(component.parameterId){const type=project.variables.find(v=>v.id===component.parameterId)?.type;return type==='asset'?undefined:type;}
 return component.preference?playerPreferences[component.preference]?.type:undefined;
}
export function uiControlEventType(project: Project, componentId: unknown, pageId?: string, scope?: unknown) {
 return uiControlValueType(project, uiInputEventComponent(project, componentId, pageId, scope));
}

export const uiTextCommitMethods={enter:'按 Enter',focusLost:'离开输入框'} as const;
export type UiTextCommitMethod=keyof typeof uiTextCommitMethods;
export function uiTextInput(project:Project,component?:UiComponent){
 const variable=project.variables.find(v=>v.id===component?.parameterId);
 const output = uiControllerPageOutput(component); if (output) return output.type === 'string' && !component?.selector?.options.length;
 return !!component&&['preference','preferenceChoice'].includes(component.kind)&&variable?.type==='string'&&!variable.setting?.options?.length&&!(component.kind==='preferenceChoice'&&component.selector?.optionsSource==='component'&&component.selector.options.length);
}
