import { useMemo, type RefObject } from 'react';
import { ArrowUpCircle, Check, ChevronRight, Files, Layers, LayoutTemplate, Package, Palette, Puzzle, Search, Table2, Workflow } from 'lucide-react';
import { extensionCapabilityKeywords, type ExtensionCapability } from '../core/extension-capabilities';
import { extensionCoverPath } from '../core/extension-cover';
import type { ExtensionManifest, InstalledExtension } from '../core/extension-state';
import { compareExtensionVersions } from '../core/extensions';
import { ExtensionCover } from './ExtensionCover';

type ResourceKind = 'asset' | ExtensionManifest['provides'][number]['kind'];
export const resourceName = {
  editorPage: '编辑器页面', gamePreset: '玩法预设', dataTable: '数据表', page: '界面', theme: '基础主题',
  prefab: '预制体', animationPreset: '界面动画预设', flowStyle: '节点外观预设', clickPlan: '点击步骤组合',
  component: '组件', blueprint: '蓝图', asset: '素材', gamePage: '玩法页面',
} as const;
export const resourceIcon = {
  editorPage: LayoutTemplate, gamePreset: Layers, dataTable: Table2, page: LayoutTemplate, theme: Palette,
  prefab: Package, animationPreset: Workflow, flowStyle: Workflow, clickPlan: Workflow, component: Puzzle,
  blueprint: Workflow, asset: Files, gamePage: LayoutTemplate,
};
const groups: { name: string; kinds: ResourceKind[] }[] = [
  { name: '玩法与数据', kinds: ['editorPage', 'gamePreset', 'dataTable'] },
  { name: '界面与外观', kinds: ['page', 'theme', 'prefab', 'animationPreset', 'flowStyle', 'clickPlan'] },
  { name: '逻辑与素材', kinds: ['component', 'blueprint', 'asset'] },
];
const states = { available: '未添加', installed: '已添加', update: '可更新', hidden: '已隐藏入口', development: '开发快照' };
export type BrowserFilters = { query: string; kind: ResourceKind | 'all'; status: keyof typeof states | 'all' };
export const defaultFilters: BrowserFilters = { query: '', kind: 'all', status: 'all' };

export function catalogEntry(manifest: ExtensionManifest, latest: ExtensionManifest | undefined, installed: InstalledExtension | undefined,
  legacyComponents: readonly string[], entries: ExtensionCapability[]) {
  const components = new Set(legacyComponents);
  if (installed?.version === manifest.version) {
    for (const item of installed.resources) {
      if (item.kind === 'blueprint' && item.baseline.componentDefinition) components.add(item.id);
    }
  }
  const counts = new Map<ResourceKind, number>();
  for (const resource of manifest.provides) {
    const kind = resource.kind === 'blueprint' && components.has(resource.id) ? 'component' : resource.kind;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const media = manifest.files.filter(file => file.path !== extensionCoverPath).length;
  if (media) counts.set('asset', media);
  // 安装后也可按实际注册的能力检索，例如编辑页随附的起步预设。
  const kinds = new Set(counts.keys());
  for (const entry of entries) kinds.add(entry.kind === 'node' ? 'blueprint' : entry.kind);
  const update = !!installed && !installed.development && !!latest && compareExtensionVersions(latest.version, installed.version) > 0;
  const hidden = entries.some(entry => !entry.visible);
  const status = installed?.development ? 'development' : update ? 'update' : hidden ? 'hidden' : installed ? 'installed' : 'available';
  const keywords = [manifest.name, manifest.id, manifest.description, manifest.author, manifest.version,
    ...manifest.provides.flatMap(resource => [resource.name, resource.id]), ...entries.flatMap(extensionCapabilityKeywords),
    ...Array.from(kinds, kind => resourceName[kind]), kinds.has('editorPage') ? '编辑页' : '', kinds.has('clickPlan') ? '点击步骤预设' : ''];
  return { manifest, kinds, counts, installed: !!installed, update, hidden, status, text: keywords.join(' ').toLocaleLowerCase() } as const;
}

type Entry = ReturnType<typeof catalogEntry>;

export function filterCatalog(entries: Entry[], { query, kind, status }: BrowserFilters) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  return entries.filter(entry => {
    if (kind !== 'all' && !entry.kinds.has(kind)) return false;
    if (status === 'installed' && !entry.installed || status === 'available' && entry.installed) return false;
    if (status === 'update' && !entry.update || status === 'hidden' && !entry.hidden) return false;
    if (status === 'development' && entry.status !== 'development') return false;
    return terms.every(term => entry.text.includes(term));
  });
}

export function ExtensionBrowserTools({ input, entries, filters, change, installed, count, unavailable, reset }: {
  input: RefObject<HTMLInputElement | null>; entries: Entry[]; filters: BrowserFilters; change: (next: Partial<BrowserFilters>) => void;
  installed: boolean; count: number; unavailable: boolean; reset: () => void;
}) {
  const types = useMemo(() => new Set(entries.flatMap(item => [...item.kinds])), [entries]);
  const statuses: (keyof typeof states)[] = installed ? ['update', 'hidden', 'development'] : ['available', 'installed', 'update'];
  const filtered = filters.kind !== 'all' || filters.status !== 'all' || !!filters.query.trim();
  return <div className="extension-browser-tools">
    <label className="extension-search"><Search size={16} aria-hidden="true" />
      <input ref={input} type="search" aria-label="搜索扩展" placeholder={installed ? '搜索扩展、节点、字段或模板' : '搜索名称、用途、内容或作者'}
        value={filters.query} onChange={event => change({ query: event.target.value })} />
    </label>
    <div className="extension-filters">
      <select aria-label="扩展内容类型" value={filters.kind} onChange={event => change({ kind: event.target.value as BrowserFilters['kind'] })}>
        <option value="all">全部类型</option>
        {groups.map(group => {
          const kinds = group.kinds.filter(kind => types.has(kind) || kind === filters.kind);
          return kinds.length > 0 && <optgroup key={group.name} label={group.name}>
            {kinds.map(kind => <option key={kind} value={kind}>{resourceName[kind]}</option>)}
          </optgroup>;
        })}
      </select>
      <select aria-label="扩展状态" value={filters.status} onChange={event => change({ status: event.target.value as BrowserFilters['status'] })}>
        <option value="all">全部状态</option>
        {statuses.map(status => <option key={status} value={status}>{states[status]}</option>)}
      </select>
    </div>
    <div className="extension-catalog-heading">
      <span role="status">{!unavailable && (filtered ? '匹配 ' + count + ' 个扩展' : count + ' 个扩展')}</span>
      {filtered && count > 0 && <button type="button" className="text-button" onClick={reset}>清除筛选</button>}
    </div>
  </div>;
}

export function ExtensionCard({ entry, coverRevision, highlighted, onOpen }: {
  entry: Entry; coverRevision: number; highlighted: boolean; onOpen: () => void;
}) {
  const { manifest, counts, status } = entry;
  const kinds = groups.flatMap(group => group.kinds.filter(kind => counts.has(kind)));
  const Icon = resourceIcon[kinds[0]] ?? Package;
  const summary = kinds.map(kind => resourceName[kind] + ' ' + counts.get(kind));
  const description = manifest.description.trim().split(/(?<=[。！？])|(?<=[.!?])\s+|\n/u, 1)[0];
  return <button type="button" className={'extension-card' + (highlighted ? ' extension-card-highlighted' : '')}
    data-extension-id={manifest.id} aria-label={manifest.name} aria-description={states[status] + '，' + summary.join('，')} onClick={onOpen}>
    <span className="extension-card-title">
      <strong title={manifest.name}>{manifest.name}</strong><span className="extension-card-version">v{manifest.version}</span>
      {status !== 'available' && <span className={'extension-card-status' + (entry.update ? ' has-update' : '')}>
        {entry.update ? <ArrowUpCircle size={13} aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}{states[status]}
      </span>}
    </span>
    <span className="extension-card-body">
      <ExtensionCover manifest={manifest} revision={coverRevision} fallback={<Icon size={30} />} />
      <span className="extension-card-copy">
        <span className="extension-card-description">{description || manifest.provides.map(resource => resource.name).join('、')}</span>
        <span className="extension-card-kinds" title={summary.join(' · ')}>{summary.slice(0, 3).map(item => <span key={item}>{item}</span>)}
          {summary.length > 3 && <span>+{summary.length - 3} 类</span>}
        </span>
      </span>
    </span>
    <span className="extension-card-footer"><span title={manifest.author}>{manifest.author}</span>
      <span>{entry.update ? '查看更新' : entry.installed ? '查看详情' : '查看并添加'}<ChevronRight size={14} aria-hidden="true" /></span>
    </span>
  </button>;
}
