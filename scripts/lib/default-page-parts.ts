import type { CustomUiPage, UiComponent } from '../../src/core/model';

export function defaultPageParts(page: CustomUiPage) {
  const root = (name: string) => {
    const object = page.components.find(item => item.objectRoot && item.name === name);
    if (!object) throw new Error(`测试页面“${page.name}”缺少对象“${name}”。`);
    return object;
  };
  const member = (owner: UiComponent, kind: UiComponent['kind']) => {
    const component = page.components.find(item => item.objectId === owner.id && item.kind === kind);
    if (!component) throw new Error(`测试对象“${owner.name}”缺少组件 ${kind}。`);
    return component;
  };
  const titleObject = root('页面标题'), closeObject = root('关闭按钮');
  return { titleObject, titleText: member(titleObject, 'text'), closeObject, closeInput: member(closeObject, 'button'), closeText: member(closeObject, 'text') };
}
