import { blueprintScreens } from './blueprint';
import { validBlueprintTaskValue } from './blueprint-tasks';
import { declaredUiComponents, type BlueprintPin, type Project } from './model';
import { projectStageObjects } from './stage-object-projection';
import { uiPage } from './ui-pages';

export function validBlueprintInput(project: Project, pin: BlueprintPin, value: unknown): boolean {
  if (value === undefined) return !pin.required;
  if (!validBlueprintTaskValue(pin.dataType, value)) return false;
  if (value === '') return !pin.required;
  switch (pin.dataType) {
    case 'asset': return project.assets.some(item => item.id === value);
    case 'scene': return project.scenes.some(item => item.id === value);
    case 'story': return project.nodes.some(item => item.kind === 'passage' && item.id === value);
    case 'character': return project.characters.some(item => item.id === value);
    case 'ui': return typeof value === 'string' && (Object.hasOwn(blueprintScreens, value) || !!uiPage(project, value));
    case 'component': return declaredUiComponents(project).some(item => item.id === value);
    case 'stageObject': return projectStageObjects(project).some(item => item.id === value);
    case 'uiObject': return false;
    default: return true;
  }
}
