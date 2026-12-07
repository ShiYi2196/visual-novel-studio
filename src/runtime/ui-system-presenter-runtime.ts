import type { Project } from '../core/model';
import { builtinUiPages, type BuiltinUiPage } from '../core/ui-page-catalog';
import { pageSupportsSystemRole, systemPageTarget } from '../core/ui-system-presenters';
import { pythonLiteral } from './literals';

export function systemPresenterScreens(project: Project) {
  const roles = Object.keys(builtinUiPages) as BuiltinUiPage[];
  const targets = Object.fromEntries(roles.flatMap(role => {
    const target = systemPageTarget(project, role);
    return target === `ui:${role}` ? [] : [[role, target]];
  }));
  const dialoguePages = project.ui.customPages.filter(page => page.id !== project.gameRuntime?.pageId).map(page => page.id);
  return {
    targets, dialoguePages,
    body(role: BuiltinUiPage, original: string, args = '') {
      const target = targets[role];
      if (!target) return original;
      return `    use vn_system_presenter(${pythonLiteral(target)}, ${pythonLiteral(role)}${args})`;
    },
    runtime: `init python:
    vn_system_page_targets = ${pythonLiteral(targets)}
    vn_system_dialogue_presenters = frozenset(${pythonLiteral(dialoguePages)})
    vn_system_host_roles = ${pythonLiteral(Object.fromEntries(roles.flatMap(role => builtinUiPages[role].hosts.map(host => [host, role]))))}
    vn_system_presenter_hosts = ${pythonLiteral(Object.fromEntries(project.ui.customPages.flatMap(page => {
      const hosts = roles.filter(role => role !== 'messageBox' && (targets[role] === page.id || role === 'say' && dialoguePages.includes(page.id))).flatMap(role => builtinUiPages[role].hosts);
      return hosts.length ? [[page.id, hosts]] : [];
    })))}

    def vn_system_page_target(role):
        override = getattr(store, "vn_story_dialogue_page", None) if role == "say" else None
        if override == "ui:say" or override in vn_system_dialogue_presenters: return override
        return vn_system_page_targets.get(role, "ui:" + role)

    def vn_system_screen_page(screen):
        if screen is None: return None
        role = vn_system_host_roles.get(screen.screen_name[0])
        if role == "messageBox": return screen.scope.get("_vn_confirmation_page")
        return vn_system_page_target(role) if role else None

screen vn_system_presenter(page_id, role, request=None):
    $ _vn_owner = vn_ui_native_page_scope(page_id)
    use vn_native_page_removal(page_id)
    use expression ("vn_custom_page_body_" + page_id) pass (_vn_session=_vn_owner, _vn_host=role, _vn_request=request) id (role, page_id)
`,
  };
}
