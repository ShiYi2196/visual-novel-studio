import { useMemo } from 'react';
import type { PackageResource } from '../core/extension-package';
import type { ExtensionOrigin, InstalledExtension } from '../core/extension-state';

type SourceResource = Pick<PackageResource, 'id' | 'name' | 'kind' | 'sources'> & { component?: boolean };
type SourceEntry = { resource: SourceResource; kind: keyof typeof resourceNames; direct: boolean; inherited: boolean };
type SourceGroup = { origin: ExtensionOrigin; resources: Map<string, SourceEntry> };

const resourceNames = { page: '页面', blueprint: '蓝图', component: '组件', asset: '素材', theme: '基础主题', flowStyle: '节点外观预设', animationPreset: '界面动画预设', clickPlan: '点击步骤组合', prefab: '控件预制体', gamePage: '玩法页面', dataTable: '数据表', gamePreset: '玩法预设', editorPage: '编辑器页面' } as const;
const sourceKey = (origin: ExtensionOrigin) => JSON.stringify([origin.id, origin.name, origin.version, origin.author, origin.license]);

export function ExtensionSources({ resources, installed }: { resources: readonly SourceResource[]; installed?: InstalledExtension }) {
  const groups = useMemo(() => {
    const byOrigin = new Map<string, SourceGroup>();
    const add = (origin: ExtensionOrigin, resource: SourceResource, direct = false) => {
      const key = sourceKey(origin);
      let group = byOrigin.get(key);
      if (!group) { group = { origin, resources: new Map() }; byOrigin.set(key, group); }
      const kind = resource.component && resource.kind === 'blueprint' ? 'component' : resource.kind;
      const resourceKey = `${kind}/${resource.id}`;
      const entry = group.resources.get(resourceKey) ?? { resource, kind, direct: false, inherited: false };
      if (direct) entry.direct = true; else entry.inherited = true;
      group.resources.set(resourceKey, entry);
    };
    for (const resource of resources) for (const origin of resource.sources ?? []) add(origin, resource);
    if (installed) for (const resource of installed.resources) {
      const attribution = resource.attribution ?? installed.manifest;
      add({ id: installed.id, name: attribution.name, version: resource.baselineVersion, author: attribution.author, license: attribution.license }, resource, true);
    }
    return [...byOrigin.entries()];
  }, [resources, installed]);
  return <section className="extension-section extension-sources" data-extension-sources aria-label="内容来源">
    <h4>内容来源<small>{groups.length ? `${groups.length} 份来源记录` : '无其他扩展来源'}</small></h4>
    {installed && <p className="extension-carried">直接归属按每项内容的基准版本显示；来自更早扩展的作者和许可一并保留。</p>}
    {!groups.length ? <p className="extension-carried">这些内容没有记录来自其他扩展的来源。</p> : <ul className="extension-source-list">{groups.map(([key, group]) => <li key={key} data-extension-source={group.origin.id}>
      <h5>{group.origin.name}</h5>
      <dl className="extension-source-metadata">
        <div><dt>原包编号</dt><dd>{group.origin.id}</dd></div>
        <div><dt>原包版本</dt><dd>v{group.origin.version}</dd></div>
        <div><dt>原作者</dt><dd>{group.origin.author}</dd></div>
        <div className="extension-source-license"><dt>原许可</dt><dd>{group.origin.license}</dd></div>
      </dl>
      <details className="extension-source-contents" open={group.resources.size <= 4}>
        <summary>对应 {group.resources.size} 项内容</summary>
        <ul className="extension-source-resources" aria-label={`${group.origin.name}对应的资源`}>{[...group.resources.entries()].map(([resourceKey, entry]) => <li key={resourceKey}><span>{resourceNames[entry.kind]} · {entry.resource.name}</span>{installed && <small>{[entry.direct && '直接归属', entry.inherited && '继承来源'].filter(Boolean).join('、')}</small>}</li>)}</ul>
      </details>
    </li>)}</ul>}
  </section>;
}
