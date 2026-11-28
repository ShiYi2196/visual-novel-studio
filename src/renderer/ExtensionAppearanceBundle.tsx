import { useMemo, useState } from 'react';
import { LayoutTemplate } from 'lucide-react';
import type { Project } from '../core/model';
import type { ExtensionCommand, InstalledExtension } from '../core/extension-state';
import { extensionAppearanceActive, extensionAppearanceGroups, extensionAppearanceSelection } from '../core/extension-bundle';

export function ExtensionAppearanceBundle({ project, installed, busy, onReview }: {
  project: Project; installed: InstalledExtension; busy: boolean; onReview: (command: ExtensionCommand, title: string, confirm: string) => void;
}) {
  const schemeId = project.ui.activeInstanceId ?? 'base';
  const schemeName = project.ui.instances?.find(scheme => scheme.id === schemeId)?.name ?? '基础界面';
  const groups = useMemo(() => extensionAppearanceGroups(installed), [installed]);
  const defaults = useMemo(() => extensionAppearanceSelection(project, installed), [project, installed]);
  const scope = `${installed.id}:${installed.version}:${schemeId}:${groups.map(group => group.resources.map(resource => resource.id).join(',')).join(';')}`;
  const [selection, setSelection] = useState<{ scope: string; ids: string[] }>();
  const selected = selection?.scope === scope ? selection.ids : defaults;
  const active = groups.flatMap(group => group.resources.filter(resource => extensionAppearanceActive(project, installed, resource))).map(resource => resource.id);
  const changed = selected.some(id => !active.includes(id));
  const updateGroup = (groupKey: string, resourceId: string) => {
    const groupIds = new Set(groups.find(group => group.key === groupKey)?.resources.map(resource => resource.id));
    setSelection({ scope, ids: [...selected.filter(id => !groupIds.has(id)), ...(resourceId ? [resourceId] : [])] });
  };
  if (!groups.length) return null;
  return <section className="extension-appearance-bundle" aria-label="整套替换界面">
    <div><h4>用这套界面开始创作</h4><p>将「{schemeName}」的界面和配套素材一起替换。剧本、角色和剧情配乐保持原样。</p><p>应用后不会自动保存，可回主窗口点击“撤销”或按 Ctrl+Z，一次撤销本次替换。</p>{groups.some(group => group.resources[0].kind === 'theme') && <p>配套的基础主题设置会同时影响沿用这些设置的其他界面方案。</p>}</div>
    <div className="extension-actions"><button type="button" className="primary" disabled={busy || !selected.length || !changed} onClick={() => onReview({ kind: 'adopt-bundle', packageId: installed.id, schemeId, resourceIds: selected }, `整套替换：${installed.name} · ${schemeName}`, '确认整套替换')}><LayoutTemplate size={15} />{!selected.length ? '请选择替换范围' : changed ? '一键替换界面与素材' : '已采用所选界面'}</button>
    </div>
    <details><summary>选择替换范围 · {selected.length} 项</summary><div className="extension-appearance-choices">{groups.map(group => {
      const current = group.resources.find(resource => selected.includes(resource.id));
      return <label key={group.key}><span>{group.name}</span><select aria-label={`替换${group.name}`} value={current?.id ?? ''} onChange={event => updateGroup(group.key, event.target.value)}><option value="">保持当前内容</option>{group.resources.map(resource => <option key={resource.id} value={resource.id}>{resource.name}</option>)}</select></label>;
    })}</div></details>
  </section>;
}
