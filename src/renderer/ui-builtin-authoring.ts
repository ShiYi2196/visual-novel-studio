import { makeId, type Project, type UiComponent } from '../core/model';
import { createUiBuiltinMount, uiAttachableBuiltinDescriptions, uiBuiltinAcceptsHost } from '../core/ui-builtin-components';
import { componentName } from '../core/ui-names';
import { requireProjectFormat } from '../core/project-format';
import { assertUnlocked, editTarget, templatePage } from '../core/ui-component-templates';
import type { Commit } from './editor';
import type { UiBuiltinMenuItem } from './UiComponentMenu';

export function uiBuiltinMenuItemsForHost(project: Project, host: UiComponent, pageId: string, commit: Commit): UiBuiltinMenuItem[] {
  return uiAttachableBuiltinDescriptions
    .filter(description => uiBuiltinAcceptsHost(description, host))
    .map(description => ({
      id: description.type,
      name: description.name,
      description: description.description,
      keywords: `${description.type} 内置组件 ${description.fields ? Object.values(description.fields).map(field => field.name).join(' ') : ''}`,
      problem: host.editor?.locked ? `请先解锁“${componentName(host)}”。`
        : host.scriptBehaviors?.some(behavior => behavior.builtin?.type === description.type) ? `此对象已添加${description.name}。` : undefined,
      select: () => {
        const result = commit(`添加${description.name}`, draft => {
          const page = templatePage(draft, pageId), component = page?.components.find(item => item.id === host.id);
          if (!page || !component || component.kind !== host.kind) throw new Error('目标组件或页面已变化，请重新选择。');
          assertUnlocked(page, component);
          if (component.scriptBehaviors?.some(behavior => behavior.builtin?.type === description.type)) throw new Error(`此对象已添加${description.name}。`);
          requireProjectFormat(draft, description.minimumProjectFormat);
          const target = editTarget(draft, page, component);
          (target.scriptBehaviors ??= []).push(createUiBuiltinMount(description, makeId('builtin')));
        }, { separate: true });
        return result === false ? '作品已变化，请重新选择目标组件。' : undefined;
      },
    }));
}
