import { declaredUiComponents, type Project, type UiPageParameter } from '../core/model';
import { uiPageParameterDefault } from '../core/ui-page-interface';
import { uiPage } from '../core/ui-pages';

export function uiPageParameterSummary(project: Project, parameter: UiPageParameter): string {
  if (parameter.direction === 'input' && parameter.defaultValue === undefined) return parameter.required ? '必填 · 无默认值' : '未指定默认值';
  const value = uiPageParameterDefault(parameter);
  let text: string;
  if (typeof value === 'object') {
    const count = Object.keys(value).length;
    text = count ? `${count} 项变换覆盖` : '沿用设计';
  } else if (parameter.dataType === 'boolean') text = value ? '是' : '否';
  else if (parameter.dataType === 'number') text = String(value);
  else if (parameter.dataType === 'string') text = value === '' ? '空文字' : `「${String(value)}」`;
  else if (value === '') text = '未选择';
  else if (parameter.dataType === 'component') {
    const component = declaredUiComponents(project).find(item => item.id === value);
    text = component ? component.name || component.text || '界面组件' : '引用已不存在';
  }
  else {
    const name = parameter.dataType === 'asset' ? project.assets.find(item => item.id === value)?.name
      : parameter.dataType === 'character' ? project.characters.find(item => item.id === value)?.name
      : parameter.dataType === 'scene' ? project.scenes.find(item => item.id === value)?.name
      : parameter.dataType === 'story' ? project.nodes.find(item => item.kind === 'passage' && item.id === value)?.name
      : parameter.dataType === 'ui' ? uiPage(project, String(value))?.name : undefined;
    text = name || '引用已不存在';
  }
  return `${parameter.required ? '必填 · ' : ''}默认：${text}`;
}
