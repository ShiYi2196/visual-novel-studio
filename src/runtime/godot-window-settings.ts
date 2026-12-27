import { gameRuntimeBindingValue, gameRuntimeSlots, gameRuntimeVisualPage, validGameRuntimeValue } from '../core/game-runtime';
import type { Diagnostic, Project, VariableValue } from '../core/model';
import { playerPreferences } from '../core/preferences';
import { uiPropertyControlProblem } from '../core/ui-property-control';

type WindowBinding = { activeId?: string } & ({ parameterId: string } | { constant: boolean | string } | { preference: string });
type WindowSettings = Partial<Record<'fullscreen' | 'windowSize', WindowBinding>>;

export function prepareGodotWindowSettings(project: Project, values: Readonly<Record<string, VariableValue>>, warnings: Diagnostic[],
  options: { key: keyof WindowSettings }[] = []) {
  const settings: WindowSettings = {};
  const roots = new Map(gameRuntimeVisualPage(project)?.components.map(component => [component.id, component] as const));
  const variables = new Map(project.variables.map(variable => [variable.id, variable]));
  const warn = (message: string) => {
    if (warnings.length < 100) warnings.push({ severity: 'warning', code: 'preview.godot.windowSettings', message });
  };
  for (const { object, component, key, binding } of gameRuntimeSlots(project)) {
    if (component.builtin?.type !== 'windowSettings' || (key !== 'fullscreen' && key !== 'windowSize')) continue;
    const name = `常驻对象「${object.name}」的${playerPreferences[key].name}`;
    const root = object.uiObjectId ? roots.get(object.uiObjectId) : undefined;
    if (object.uiObjectId && (!root?.objectRoot || root.parentId)) {
      warn(`${name}关联的画布根对象已不存在。`);
      continue;
    }
    const control = root?.propertyControls?.active;
    if (!control && root?.active === false) continue;
    const activeId = control?.parameterId;
    if (root && control) {
      const parameter = activeId && variables.get(activeId);
      if (!parameter || parameter.source || parameter.type !== 'boolean' || uiPropertyControlProblem(project, root, 'active', control)) {
        warn(`${name}的启用状态需要直接关联普通开关参数。`);
        continue;
      }
    }
    if (binding.source === 'parameter') {
      const parameter = variables.get(binding.parameterId);
      if (!parameter || parameter.source || parameter.type !== playerPreferences[key].type) {
        warn(`${name}需要同类型、可修改的普通参数。`);
        continue;
      }
    }
    const value = gameRuntimeBindingValue(project, binding, values);
    if ((typeof value !== 'string' && typeof value !== 'boolean') || !validGameRuntimeValue(key, value)) {
      warn(`${name}的起始值超出可用范围。`);
      continue;
    }
    if (settings[key]) {
      warn(`${name}已由其他常驻组件负责。`);
      continue;
    }
    const source = binding.source === 'parameter' ? { parameterId: binding.parameterId } : { constant: value };
    settings[key] = activeId ? { ...source, activeId } : source;
  }
  for (const { key } of options) settings[key] ??= { preference: key };
  return settings.fullscreen || settings.windowSize ? settings : undefined;
}
