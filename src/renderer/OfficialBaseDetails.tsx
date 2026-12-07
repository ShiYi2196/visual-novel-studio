import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Copy, ExternalLink } from 'lucide-react';
import type { ExtensionSource } from '../core/extension-package';
import type { Project, UiComponent } from '../core/model';
import { folderTrail } from '../core/content-browser';
import { officialBaseResources } from '../core/official-base-resources';
import { uiBuiltinComponentDescriptions } from '../core/ui-builtin-components';
import { uiComponentCatalog } from '../core/ui-component-catalog';
import { lazyWorkspace } from './lazy-workspace';
import './official-base-details.css';

const GraphView = lazyWorkspace('内置组件源码', () => import('./ContentPackageGraphPreview').then(module => module.ContentPackageGraphView));
const PrefabView = lazyWorkspace('内置预制体预览', () => import('./UiLogicPreview').then(module => module.UiLogicPreview));

function ObjectTree({ components, parent }: { components: UiComponent[]; parent?: string }) {
  return <ul>{components.filter(component => (component.objectId ?? component.parentId) === parent).map(component => <li key={component.id}>
    {component.objectRoot ? <details><summary>{component.name || '对象'}</summary><ObjectTree components={components} parent={component.id} /></details>
      : <span>{component.name || uiComponentCatalog[component.kind].name} · {uiComponentCatalog[component.kind].name}</span>}
    {component.scriptBehaviors?.map(mount => <small key={mount.id}>{mount.builtin ? `引擎能力：${uiBuiltinComponentDescriptions.get(mount.builtin.type)?.name ?? mount.builtin.type}` : '挂载组件定义'}</small>)}
  </li>)}</ul>;
}

export function OfficialBaseDetails({ source, resourceKey, project, destinationFolderId, busy, onCopy, onPreview }: {
  source: ExtensionSource; resourceKey: string; project: Project; destinationFolderId?: string; busy?: boolean;
  onCopy?: (key: string, destinationFolderId?: string) => Promise<void>; onPreview: () => void;
}) {
  const live = useRef(true), working = useRef(false);
  const [folderId, setFolderId] = useState(destinationFolderId ?? ''), [pending, setPending] = useState(false), [message, setMessage] = useState('');
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const item = officialBaseResources(source).find(item => item.key === resourceKey);
  const graph = item && source.project.blueprints.find(graph => graph.id === item.id);
  const prefab = item && source.project.ui.prefabs?.find(prefab => prefab.id === item.id);
  const folders = project.contentBrowser?.folders ?? [];
  useEffect(() => { if (folderId && !folders.some(folder => folder.id === folderId)) setFolderId(''); }, [folders, folderId]);
  if (!item) return null;
  const copy = async () => {
    if (!onCopy || working.current || busy) return;
    working.current = true; setPending(true); setMessage('');
    try { await onCopy(item.key, folderId || undefined); if (live.current) setMessage(`已复制「${item.name}」和所需依赖，可在项目资源中编辑或撤销。`); }
    catch (reason) { if (live.current) setMessage(reason instanceof Error ? reason.message : String(reason)); }
    finally { working.current = false; if (live.current) setPending(false); }
  };
  return <div className="content-builtin-details" data-official-resource-detail={resourceKey}>
    <strong>{item.name}</strong><small>内置 · {item.implementation} · 只读</small><p>{item.description}</p>
    <div className="content-detail-actions"><button type="button" className="small-button" onClick={onPreview}>{prefab ? '预览对象结构' : graph?.script ? '查看脚本源码' : '查看蓝图源码'}</button></div>
    <label>复制到<select aria-label="内置资源目标文件夹" value={folderId} disabled={pending || busy} onChange={event => setFolderId(event.target.value)}><option value="">项目资源</option>{folders.map(folder => <option key={folder.id} value={folder.id}>{folderTrail(project, folder.id).map(entry => entry.name).join(' / ')}</option>)}</select></label>
    <button type="button" className="small-button" disabled={!onCopy || pending || busy} onClick={() => void copy()}><Copy size={14} />复制到项目</button>
    {message && <p role="status">{message}</p>}
    {graph && !!graph.exposedInputs.length && <details><summary>公开字段 · {graph.exposedInputs.length}</summary><dl>{graph.exposedInputs.map(field => <div key={field.id}><dt>{field.name}</dt><dd>{field.description || field.dataType}</dd></div>)}</dl></details>}
    {prefab && <details className="content-builtin-structure"><summary>对象与组件结构</summary><ObjectTree components={prefab.components} /></details>}
    <small>复制后独立编辑，内置版本不会覆盖你的副本。</small>
  </div>;
}

export function OfficialBaseSummary({ source, capability, error, retry, reveal }: { source?: ExtensionSource; capability?: string; error: string; retry: () => void; reveal: () => void }) {
  const field = capability ? uiBuiltinComponentDescriptions.get(capability) : undefined;
  const resources = source ? officialBaseResources(source) : [];
  return <div className="content-package-summary"><strong>内置</strong><span>{source ? `v${source.manifest.version} · 原件只读` : error ? '读取失败' : '正在读取…'}</span>
    {source && <><p>{resources.filter(item => item.kind === '组件').length}个组件 · {resources.filter(item => item.kind === '预制体').length}个预制体</p><p>双击查看实现，复制到项目后修改。</p><small>许可：{source.manifest.license}</small></>}
    {error && <><p role="alert">{error}</p><button type="button" className="small-button" onClick={retry}>重新读取</button></>}
    <button type="button" className="small-button" onClick={reveal}><ExternalLink size={14} />打开包所在文件夹</button>
    <details key={capability ?? 'summary'} open={field ? true : undefined} className="content-builtin-capabilities"><summary>{field ? field.name + ' · 引擎能力' : '引擎基础能力'}</summary>
      <p>绘制、输入、存档和列表填充由引擎实现，可在组件上配置；这里的组件定义与预制体可复制修改。</p>
      {field && <><p>{field.description}</p><dl>{Object.entries(field.fields).map(([key, value]) => <div key={key}><dt>{value.name}</dt><dd>{value.description || value.type}</dd></div>)}</dl></>}
    </details>
  </div>;
}

export function OfficialBasePreview({ source, resourceKey, onBack }: { source: ExtensionSource; resourceKey: string; onBack: () => void }) {
  const item = officialBaseResources(source).find(item => item.key === resourceKey);
  const graph = item && source.project.blueprints.find(graph => graph.id === item.id);
  const prefab = item && source.project.ui.prefabs?.find(prefab => prefab.id === item.id);
  const preview = useMemo(() => {
    if (!prefab) return undefined;
    const current = structuredClone(source.project), components = structuredClone(prefab.components);
    const page = components[0].page, pageId = page === 'custom' ? 'official_preview' : 'ui:' + page;
    current.blueprints = [...current.blueprints.filter(graph => !prefab.graphs.some(embedded => embedded.id === graph.id)), ...structuredClone(prefab.graphs)];
    current.ui.components = page === 'custom' ? [] : components;
    current.ui.customPages = page === 'custom' ? [{ id: pageId, name: prefab.name, modal: true, components: components.filter(component => component.page === 'custom') }] : [];
    if (page !== 'custom') current.ui.pages = { [page]: { layout: 'custom' } };
    return { project: current, components, pageId };
  }, [source, prefab]);
  return <section className="content-builtin-preview" aria-label={`内置预览 ${item?.name ?? ''}`}>
    <header><button type="button" className="small-button" onClick={onBack}><ArrowLeft size={14} />返回资源列表</button><strong>{item?.name}</strong><small>只读</small></header>
    {graph ? <GraphView graph={graph} /> : preview ? <PrefabView key={prefab!.id} {...preview} assetUrl={() => undefined} /> : <p>资源已不存在。</p>}
  </section>;
}
