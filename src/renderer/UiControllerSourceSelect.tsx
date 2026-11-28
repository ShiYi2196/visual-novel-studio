import type { Project } from '../core/model';
import { preferenceInfo } from '../core/preferences';
import { uiControllerActionLabel, type UiControllerChoice } from '../core/ui-controller-routes';
import type { UiControllerSlotSource } from '../core/ui-controller-schema';
import { bindingNames, componentNames, uiStageDisplayName } from '../core/ui-names';
import { uiPageInterface } from '../core/ui-page-interface';

const displayPropertyName = { text: '文字', value: '数值', visible: '可见性', asset: '素材' } as const;

export function uiControllerSourceLabel(project: Project, route: UiControllerSlotSource) {
  const parameterName = route.kind === 'input' || route.kind === 'display' ? project.variables.find(item => item.id === route.parameterId)?.name ?? '参数已不存在' : '';
  switch (route.kind) {
    case 'text': return bindingNames[route.binding];
    case 'action': return uiControllerActionLabel(project, route);
    case 'view': return componentNames[route.view];
    case 'stage': return '演出区域';
    case 'stageDisplay': return uiStageDisplayName;
    case 'input': return parameterName;
    case 'display': return `${parameterName} → ${displayPropertyName[route.property]}`;
    case 'pageInput': return `${uiPageInterface(project, route.pageId)?.inputs.find(item => item.id === route.parameterId)?.name ?? '页面输入已不存在'} → ${displayPropertyName[route.property]}`;
    case 'pageOutput': return uiPageInterface(project, route.pageId)?.outputs.find(item => item.id === route.parameterId)?.name ?? '页面返回值已不存在';
    case 'preference': return preferenceInfo(project, route.preference).name + (route.characterId ? ` · ${project.characters.find(item => item.id === route.characterId)?.name ?? '角色已不存在'}` : '');
  }
}

export function UiControllerSourceSelect({ label, value, choices, onChange, empty, unavailable, disabled }: { label: string; value: string; choices: readonly UiControllerChoice[]; onChange: (key: string) => void; empty: string; unavailable?: string; disabled?: boolean }) {
  const groups = new Map<string, UiControllerChoice[]>();
  for (const choice of choices) {
    const group = groups.get(choice.group);
    if (group) group.push(choice); else groups.set(choice.group, [choice]);
  }
  return <select aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.currentTarget.value)}>
    <option value="">{empty}</option>
    {value && unavailable && !choices.some(choice => choice.key === value) && <option value={value} disabled>{unavailable}</option>}
    {[...groups].map(([group, entries]) => <optgroup key={group} label={group}>{entries.map(choice => <option value={choice.key} key={choice.key}>{choice.label}</option>)}</optgroup>)}
  </select>;
}
