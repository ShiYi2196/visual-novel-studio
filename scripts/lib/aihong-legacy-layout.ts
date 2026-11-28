import type { Project } from '../../src/core/model';

export function requireLegacyAihongLayout(project: Project) {
  const collections = [project.ui.components, ...project.ui.customPages.map(page => page.components), ...(project.ui.instances ?? []).map(instance => instance.components)];
  if (collections.some(components => components.some(component => component.objectRoot || component.objectId))) {
    throw new Error('这份界面已经使用对象和组件，旧版模板的单项修补脚本不能修改它。请在界面编辑器调整对应组件；维护官方模板时请使用 pnpm template:aihong 从本机授权来源重新生成。');
  }
}
