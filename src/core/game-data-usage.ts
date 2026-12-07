import { declaredUiComponents, type Project, type GameDataKey } from './model';
import { gameDataInUse } from './game-data';
import { isGlobalGameDataKey } from './game-data-keys';
import { projectGraphs } from './project-resources';
import { uiClickPlanRows } from './ui-click-plan-structure';
import { uiClickStepValues } from './ui-interaction-stack-schema';
import { uiValueSourceAtoms, type UiValueStack } from './ui-value-stack-schema';

export function projectGameDataInUse(project: Project): Set<GameDataKey> {
  const used = gameDataInUse(project);
  const read = (stack: UiValueStack | undefined) => {
    if (stack) for (const atom of uiValueSourceAtoms(stack.base)) if (atom.kind === 'gameData' || atom.kind === 'row') used.add(atom.field);
  };
  for (const component of declaredUiComponents(project)) {
    read(component.transformInput?.stack);
    for (const control of Object.values(component.propertyControls ?? {})) read(control.stack);
  }
  for (const graph of projectGraphs(project)) for (const node of graph.nodes) if (node.type === 'getGameData' && isGlobalGameDataKey(node.properties.field)) used.add(node.properties.field);
  for (const plan of project.ui.clickPlans ?? []) {
    for (const port of plan.outputs ?? []) read(port.value);
    for (const step of uiClickPlanRows(plan)) for (const [, stack] of uiClickStepValues(step)) read(stack);
  }
  for (const route of Object.values(project.ui.confirmation?.routes ?? {})) {
    read(route?.when);
    for (const stack of Object.values(route?.inputs ?? {})) read(stack);
  }
  return used;
}
