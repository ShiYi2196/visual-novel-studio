import { uiComponentLimit, type Project } from './model';
import { templatePage } from './ui-object-authoring';
import { insertUiObject, uiObjectMembers } from './ui-objects';
import { uiPage } from './ui-pages';

export function uiParameterCandidates(project: Project) {
  return project.variables.filter(variable => variable.type !== 'asset' && !variable.source);
}

export function parameterControlPageProblem(project: Project, pageId: string): string | undefined {
  const page = uiPage(project, pageId);
  if (!page) return '页面已不存在，请重新选择。';
  if (page.disabled) return '该页面已停用，请先启用或选择其他页面。';
  if (page.kind === 'chapterTitle') return '章节标题已由时间轴编辑，请选择其他页面。';
}

export function parameterControlPlacement(project: Project, pageId: string, parameterId: string) {
  const page = templatePage(project, pageId);
  const control = page?.components.find(component => component.parameterId === parameterId && (component.kind === 'preference' || component.kind === 'preferenceChoice'));
  const full = !!page && !control && page.local.length + 2 > uiComponentLimit;
  return { control, full };
}

export function createParameterControl(project: Project, parameterId: string, pageId = 'ui:preferences') {
  const variable = project.variables.find(item => item.id === parameterId);
  if (!variable) throw new Error('参数不存在。');
  if (variable.type === 'asset') throw new Error('素材参数请通过组件属性关联或蓝图使用。');
  const problem = parameterControlPageProblem(project, pageId);
  if (problem) throw new Error(problem);
  const { control } = parameterControlPlacement(project, pageId, parameterId);
  if (control) return control.id;
  const owner = insertUiObject(project, pageId, 'preference', { name: variable.name, parameterId, text: variable.name, x: .12, y: .72, width: .64, height: .12 });
  return uiObjectMembers(templatePage(project, pageId)!.components, owner.id)[0].id;
}
