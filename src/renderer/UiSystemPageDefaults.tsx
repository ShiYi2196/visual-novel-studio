import { useMemo } from 'react';
import { PanelsTopLeft } from 'lucide-react';
import type { Project } from '../core/model';
import { builtinUiPages, type BuiltinUiPage } from '../core/ui-page-catalog';
import { systemPageDisplayName } from '../core/ui-pages';
import { pageSystemRoles } from '../core/ui-system-presenters';
import { assignSystemPage, systemPageAssignmentProblem, systemPageRoles } from '../core/ui-system-page-settings';
import type { Commit } from './editor';
import { Field } from './components';
import { UiPropertyGroup } from './UiPropertyGroup';
import { uiAuthoringPages } from '../core/ui-page-authoring-visibility';

export function UiSystemPageDefaults({ project, commit }: { project: Project; commit: Commit }) {
  const pages = useMemo(() => project.ui.customPages.map(page => ({ page, roles: new Set(pageSystemRoles(project, page.id)) })), [project.ui.customPages]);
  const count = Object.keys(project.ui.systemPageDefaults ?? {}).length;
  const available = useMemo(() => new Set(uiAuthoringPages(project).filter(page => page.template).map(page => page.kind)), [project]);
  const row = (role: BuiltinUiPage) => {
    const assigned = project.ui.systemPageDefaults?.[role], name = builtinUiPages[role].name;
    const problem = assigned && systemPageAssignmentProblem(project, role, assigned);
    return <div key={role}><Field label={name} layout="inline"><select aria-label={`${name}默认界面`} value={assigned ?? ''} onChange={event => {
      const pageId = event.currentTarget.value;
      commit(`设置${name}默认界面`, draft => assignSystemPage(draft, role, pageId), { separate: true });
    }}><option value="">{systemPageDisplayName(project, role)}（内置）</option>
      {problem && <option value={assigned} disabled>{project.ui.customPages.find(page => page.id === assigned)?.name ?? '页面已删除'}（待修复）</option>}
      {pages.filter(item => item.roles.has(role)).map(({ page }) => <option key={page.id} value={page.id}>{page.name}</option>)}
    </select></Field>{problem && <small role="alert">{problem}</small>}</div>;
  };
  return <UiPropertyGroup title="系统默认界面" icon={<PanelsTopLeft size={15} />} summary={count ? `${count} 项自定义` : '使用内置界面'} lazy>
    <div className="compact-parameter-grid">{systemPageRoles.filter(role => role !== 'chapterTitle' && available.has(role)).map(row)}</div>
    {available.has('chapterTitle') && <details><summary>旧版章节布局</summary>{row('chapterTitle')}</details>}
  </UiPropertyGroup>;
}
