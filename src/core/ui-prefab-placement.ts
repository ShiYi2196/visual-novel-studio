import type { Project, VariableValue } from './model';
import { addParameter, parameterNameProblem, storyParametersId } from './parameter-sets';
import { mutateProject, projectReadSnapshot } from './project-mutation';
import { instantiateUiPrefab, uiPrefabInstanceFor } from './ui-prefab';
import { setUiPrefabInstanceField } from './ui-prefab-update';
import { uiPrefabFieldChoices } from './ui-prefab-fields';

interface PrefabPlacement {
  bindings: Record<string, string>;
  create?: Record<string, string>;
  fields?: Record<string, VariableValue>;
}

export function placeUiPrefab(project: Project, prefabId: string, pageId: string, request: PrefabPlacement): string {
  const before = projectReadSnapshot(project);
  const prefab = before.ui.prefabs?.find(item => item.id === prefabId);
  if (!prefab) throw new Error('预制体已不存在。');
  const fields = Object.entries(request.fields ?? {});
  const parameters = Object.entries(request.create ?? {});
  if (!fields.length && !parameters.length) return instantiateUiPrefab(project, prefabId, pageId, request.bindings);
  let rootId = '';
  const updated = mutateProject(before, draft => {
    const bindings = { ...request.bindings };
    for (const [bindingId, name] of parameters) {
      const binding = prefab.bindings.find(item => item.id === bindingId);
      if (!binding) throw new Error('参数入口已变化，请重新选择预制体。');
      if (Object.hasOwn(bindings, bindingId)) throw new Error('请为「' + binding.name + '」选择已有参数或新建参数。');
      const problem = parameterNameProblem(draft, name);
      if (problem) throw new Error('「' + binding.name + '」的新参数名称无效。' + problem);
      const id = addParameter(draft, storyParametersId, binding.type, { persistent: false, resetWithSettings: false });
      draft.variables.find(item => item.id === id)!.name = name.trim();
      bindings[bindingId] = id;
    }
    rootId = instantiateUiPrefab(draft, prefabId, pageId, bindings);
    const instance = uiPrefabInstanceFor(draft, rootId, pageId)!;
    for (const [fieldId, value] of fields) {
      const field = prefab.exposed.find(item => item.id === fieldId);
      const member = field && prefab.components.find(item => item.id === field.componentId);
      if (!field || !member || !uiPrefabFieldChoices(member).some(choice => choice.path === field.path)) {
        throw new Error('公开字段已变化，请重新选择预制体。');
      }
      setUiPrefabInstanceField(draft, instance.id, fieldId, value);
    }
  });
  project.ui = updated.ui;
  project.blueprints = updated.blueprints;
  if (updated.variables !== before.variables) project.variables = updated.variables;
  if (updated.extensions !== before.extensions) project.extensions = updated.extensions;
  project.schemaVersion = updated.schemaVersion;
  return rootId;
}
