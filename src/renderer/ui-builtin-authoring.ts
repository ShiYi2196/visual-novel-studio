import { makeId, type Project, type UiComponent } from '../core/model';
import { builtinUiPages } from '../core/ui-page-catalog';
import { createUiBuiltinMount, uiAttachableBuiltinDescriptions, uiBuiltinAcceptsHost } from '../core/ui-builtin-components';
import { componentName } from '../core/ui-names';
import { requireProjectFormat } from '../core/project-format';
import { assertUnlocked, editTarget, templatePage } from '../core/ui-object-authoring';
import { addUiSystemPresenter } from '../core/ui-system-presenter-authoring';
import { isUiSystemPageRole, uiPageHasSystemRole, uiSystemPageRoles, uiSystemPresenterMountProblem, uiSystemPresenterType } from '../core/ui-system-presenters';
import { dialogueDisplayDefinition, isDialogueDisplayDefinition } from '../core/ui-dialogue-display';
import { addUiScriptBehavior } from './ui-behavior-authoring';
import { uiRepeatRow } from '../core/ui-repeat';
import type { Commit } from './editor';
import type { UiBuiltinMenuItem } from './UiComponentMenu';
import { managedListTypes, type ManagedListKind } from '../core/ui-managed-list-schema';
import { addManagedUiList } from '../core/ui-managed-list-authoring';
import { uiScrollbarType } from '../core/ui-scrollbar';

export function uiBuiltinMenuItemsForHost(project: Project, host: UiComponent, pageId: string, commit: Commit): UiBuiltinMenuItem[] {
  const items = uiAttachableBuiltinDescriptions
    .filter(description => uiBuiltinAcceptsHost(description, host))
    .flatMap<UiBuiltinMenuItem>(description => {
      if (description.type === uiSystemPresenterType) {
        const components = project.ui.customPages.find(page => page.id === pageId)?.components ?? [];
        const mountProblem = uiSystemPresenterMountProblem(host, components);
        const choices = uiSystemPageRoles.filter(role => !builtinUiPages[role].authoringRetired && !project.ui.disabledPages?.includes(role)
          && !components.some(component => component.scriptBehaviors?.some(behavior => behavior.builtin?.type === uiSystemPresenterType && behavior.builtin.fields.role === role)))
          .map(role => ({ id: role, name: builtinUiPages[role].name }));
        return [true, false].map(layout => ({
          id: layout ? uiSystemPresenterType : uiSystemPresenterType + ':connect',
          name: layout ? '系统呈现' : '系统呈现 · 连接现有对象',
          description: layout ? '为选定用途插入可编辑的官方布局，并连接系统数据和操作。' : '保留当前布局，为所选用途指定本页的显示和交互对象。',
          keywords: '系统呈现 页面 对白 选项 接线',
          problem: host.editor?.locked ? `请先解锁“${componentName(host)}”。` : mountProblem ?? (choices.length ? undefined : '当前页已添加所有用途。'),
          picker: { label: '系统呈现用途', selectLabel: '呈现用途', submitLabel: layout ? '添加并生成结构' : '使用现有对象', placeholder: '选择用途…', choices },
          select: (role: string) => {
            if (!isUiSystemPageRole(role) || !choices.some(choice => choice.id === role)) return '请选择有效的系统呈现用途。';
            const result = commit(`添加${builtinUiPages[role].name}呈现`, draft => addUiSystemPresenter(draft, pageId, host.id, role, layout), { separate: true });
            return result === false ? '作品已变化，请重新选择目标组件。' : undefined;
          },
        }));
      }
      return [{
      id: description.type,
      name: description.name,
      description: description.description,
      keywords: `${description.type} 内置组件 ${description.fields ? Object.values(description.fields).map(field => field.name).join(' ') : ''}`,
      problem: host.editor?.locked ? `请先解锁“${componentName(host)}”。`
        : description.type === uiScrollbarType && uiRepeatRow(templatePage(project, pageId)?.components ?? [], host) ? '请选择重复行以外的空对象。'
        : host.scriptBehaviors?.some(behavior => behavior.builtin?.type === description.type) ? `此对象已添加${description.name}。` : undefined,
      select: () => {
        const result = commit(`添加${description.name}`, draft => {
          const kind = (Object.keys(managedListTypes) as ManagedListKind[]).find(key => managedListTypes[key] === description.type);
          if (kind) { addManagedUiList(draft, pageId, host.id, kind); return; }
          const page = templatePage(draft, pageId), component = page?.components.find(item => item.id === host.id);
          if (!page || !component || component.kind !== host.kind) throw new Error('目标组件或页面已变化，请重新选择。');
          assertUnlocked(page, component);
          if (description.type === uiScrollbarType && uiRepeatRow(page.components, component)) throw new Error('请选择重复行以外的空对象。');
          if (component.scriptBehaviors?.some(behavior => behavior.builtin?.type === description.type)) throw new Error(`此对象已添加${description.name}。`);
          requireProjectFormat(draft, description.minimumProjectFormat);
          const target = editTarget(draft, page, component);
          (target.scriptBehaviors ??= []).push(createUiBuiltinMount(description, makeId('builtin')));
        }, { separate: true });
        return result === false ? '作品已变化，请重新选择目标组件。' : undefined;
      },
      }];
    });
  if (host.objectRoot && uiPageHasSystemRole(project, host.page, pageId, 'say') && !project.blueprints.some(isDialogueDisplayDefinition)) {
    items.push({ id: 'dialogueDisplay', name: '对白显示', description: '选择接收当前台词和发言人名字的文字对象。', keywords: '对话 正文 姓名 蓝图',
      problem: host.editor?.locked || uiRepeatRow(templatePage(project, pageId)?.components ?? [], host) || (host.scriptBehaviors?.length ?? 0) >= 16 ? '请选择可添加组件的非重复对象。' : undefined,
      select: () => commit('添加对白显示组件', draft => {
        const graph = dialogueDisplayDefinition(draft);
        if (!draft.blueprints.includes(graph)) draft.blueprints.push(graph);
        addUiScriptBehavior(draft, pageId, host.id, graph.id);
      }, { separate: true }) === false ? '未能添加对白显示，请重新选择对象。' : undefined,
    });
  }
  return items;
}
