import { variableAssetKind, type Project } from './model';
import { parameterSuits } from './game-data';
import { componentFieldPinType } from './component-v2-contract';
import type { ComponentField } from './component-v2-schema';

export function componentParameterValueProblem(project: Pick<Project, 'variables'>, field: ComponentField, parameterId: string, invalidSource: string): string | undefined {
  const variable = project.variables.find(item => item.id === parameterId);
  if (!variable || !parameterSuits(variable) || variable.type !== componentFieldPinType(field)) return invalidSource;
  if (field.type === 'asset' && field.assetKind && variableAssetKind(variable) !== field.assetKind) return '素材参数的素材类型与字段不一致。';
}
