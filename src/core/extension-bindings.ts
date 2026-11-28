import type { ExtensionBinding, ExtensionPageContent } from './extension-state';
import { gameDataParameterProblem, parameterSuits } from './game-data';
import type { Variable } from './model';
import { parameterKind } from './parameter-sets';
import { collectReferences, componentShape, graphShape, type CollectedReference, type ReferenceContext } from './project-references';

export const bindingAccessNames = { read: '只读', readWrite: '可读写' } as const;

export function extensionBindingMatches(binding: ExtensionBinding, variable: Variable): boolean {
  return parameterKind(variable) === binding.type && parameterSuits(variable, binding.access === 'read' ? 'read' : 'write') && !gameDataParameterProblem(variable);
}

export function bindingTargetName(variable: Variable): string {
  const storage = variable.source ? '游戏提供，只读' : variable.persistent ? '保存在本机，跨周目' : '随存档保存';
  return `${variable.name}（${storage}）`;
}

export function pageUsesParameter(page: Pick<ExtensionPageContent, 'components'> & { logic?: Pick<NonNullable<ExtensionPageContent['logic']>, 'graphs'> },
  matches: (found: CollectedReference) => boolean, context: ReferenceContext): boolean {
  return page.components.some(control => collectReferences(control, componentShape, context).some(matches))
    || !!page.logic?.graphs.some(graph => collectReferences(graph, graphShape, context).some(matches));
}
