import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, ArrowUpCircle, Box, Check, ChevronDown, ChevronLeft, ChevronRight, Files, FolderOpen, LayoutTemplate, Link2Off, Package, Palette, Puzzle, RotateCcw, Search, Settings2, Trash2, Wrench, Workflow, X } from 'lucide-react';
import type { StudioBridge } from '../core/bridge';
import { errorMessage } from '../core/error-message';
import { extensionCoverPath } from '../core/extension-cover';
import { extensionCapabilityKeywords, type ExtensionCapabilityRegistry } from '../core/extension-capabilities';
import { adoptedPage, compareExtensionVersions, extensionResourceModified, planExtension, type ExtensionCommand, type ExtensionManifest } from '../core/extensions';
import { pageName } from '../core/extension-pages';
import { packageContents, selfContainedPage, type ExtensionSource } from '../core/extension-package';
import { extensionThemeNames, readThemeSetting } from '../core/extension-theme';
import { bindingAccessNames, bindingTargetName, extensionBindingMatches } from '../core/extension-bindings';
import { parameterKindNames } from '../core/parameter-sets';
import type { Project, UiPrefab } from '../core/model';
import { officialBasePackageId } from '../core/official-base-contract';
import { lazyWorkspace } from './lazy-workspace';
import { ExtensionPageContract } from './ExtensionPageContract';
import { ComponentResourceDetails, ExtensionCapabilityDetails } from './ExtensionComponentDetails';
import { setExtensionMenuVisible, useExtensionCapabilities } from './useExtensionCapabilities';
import { ExtensionThemeDetails, themeScope, themeValueSummary } from './ExtensionThemeDetails';
import { ExtensionFlowStyleDetails, flowStyleScope } from './ExtensionFlowStyleDetails';
import { ExtensionSources } from './ExtensionSources';
import { ExtensionStoragePanel } from './ExtensionStoragePanel';
import { ExtensionLibraryLocationDialog } from './ExtensionLibraryLocationDialog';
import { ExtensionDevelopmentDialog } from './ExtensionDevelopmentDialog';
import { ExtensionCover } from './ExtensionCover';
import { ExtensionPageGallery } from './ExtensionPageGallery';
import { ExtensionAppearanceBundle } from './ExtensionAppearanceBundle';
import { ExtensionMountOptions, ExtensionMountPanel } from './ExtensionMountPanel';
import { ExtensionNativePanel } from './ExtensionNativePanel';
import { EditorPluginBrowser } from './EditorPluginBrowser';
import type { ExtensionMountPreview, ExtensionMountRequest } from '../core/extension-mount';
import './extensions.css';

const ExtensionAuthor = lazyWorkspace('制作扩展', () => import('./ExtensionAuthor').then(module => module.ExtensionAuthor), 'overlay', props => props.onClose());

interface ExtensionManagerProps {
  project: Project;
  studio: StudioBridge;
  onApply: (command: ExtensionCommand, manifest?: ExtensionManifest, mount?: ExtensionMountRequest) => Promise<string | void>;
  onClose: () => void;
  initialPackageId?: string;
  standalone?: boolean;
  blockedReason?: string;
  canSave?: boolean;
  onSave?: () => Promise<string>;
  navigation?: { packageId: string; request: number };
}

type Section = 'catalog' | 'installed';
type ResourceFilter = 'all' | 'asset' | ExtensionManifest['provides'][number]['kind'];
type BrowserFilters = { query: string; kind: ResourceFilter };
type Installed = NonNullable<Project['extensions']>['installed'][number];
type Review = { command: ExtensionCommand; manifest?: ExtensionManifest; source?: ExtensionSource; mount?: ExtensionMountPreview; project: Project; title: string; confirm: string; impacts: string[]; problems: string[]; allowed: boolean };
type ReviewAction = (command: ExtensionCommand, title: string, confirm: string, manifest?: ExtensionManifest) => void;

const resourceName = { page: '界面', blueprint: '蓝图', component: '组件', asset: '素材', theme: '基础主题', flowStyle: '节点外观预设', animationPreset: '界面动画预设', clickPlan: '点击步骤组合', prefab: '预制体', dataTable: '数据表', gamePreset: '玩法预设', gamePage: '玩法页面', editorPage: '编辑器页面' } as const;
const resourceIcon = { page: LayoutTemplate, blueprint: Workflow, component: Puzzle, asset: Files, theme: Palette, flowStyle: Workflow, animationPreset: Workflow, clickPlan: Workflow, prefab: Package, dataTable: Files, gamePreset: Puzzle, gamePage: LayoutTemplate, editorPage: LayoutTemplate } as const;
const resourceFilters: { kind: ResourceFilter; name: string }[] = [{ kind: 'all', name: '全部' }, { kind: 'editorPage', name: '编辑器页面' }, { kind: 'page', name: '界面' }, { kind: 'dataTable', name: '数据表' }, { kind: 'gamePreset', name: '玩法预设' }, { kind: 'component', name: '组件' }, { kind: 'blueprint', name: '蓝图' }, { kind: 'clickPlan', name: '点击步骤预设' }, { kind: 'theme', name: '基础主题' }, { kind: 'flowStyle', name: '节点外观预设' }, { kind: 'animationPreset', name: '界面动画预设' }, { kind: 'prefab', name: '预制体' }, { kind: 'asset', name: '素材' }];
const prefabScope = '预制体加入作品的预制体库，可在界面编辑器中反复放置并分别绑定变量。添加扩展不会自动把它放进当前页面；已有实例的更新需在预制体中检查并确认。';

function collectVersions(manifests: ExtensionManifest[]) {
  const byId = new Map<string, ExtensionManifest[]>();
  for (const manifest of manifests) {
    const versions = byId.get(manifest.id);
    if (versions) versions.push(manifest); else byId.set(manifest.id, [manifest]);
  }
  for (const versions of byId.values()) versions.sort((first, second) => compareExtensionVersions(second.version, first.version));
  return byId;
}

export function ExtensionManager({ project, studio, onApply, onClose, initialPackageId, standalone = false, blockedReason = '', canSave = false, onSave, navigation }: ExtensionManagerProps) {
  const dialog = useRef<HTMLDialogElement>(null), reviewHeading = useRef<HTMLHeadingElement>(null), pending = useRef(false);
  const reviewTrigger = useRef<HTMLElement | null>(null);
  const listViewport = useRef<HTMLDivElement>(null), detailViewport = useRef<HTMLElement>(null), detailBack = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const moreDisclosure = useRef<HTMLDetailsElement>(null), moreSummary = useRef<HTMLElement>(null);
  const listScroll = useRef<Record<Section, number>>({ catalog: 0, installed: 0 }), reviewScroll = useRef(0);
  const returnTo = useRef<{ section: Section; id: string } | undefined>(undefined);
  const [catalog, setCatalog] = useState<ExtensionManifest[]>([]), [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [section, setSection] = useState<Section>(initialPackageId ? 'installed' : 'catalog');
  const [filters, setFilters] = useState<Record<Section, BrowserFilters>>({ catalog: { query: '', kind: 'all' }, installed: { query: '', kind: 'all' } });
  const [selection, setSelection] = useState({ id: initialPackageId ?? '', version: '' });
  const [focusCard, setFocusCard] = useState<{ id: string; reveal: boolean }>(), [highlighted, setHighlighted] = useState('');
  const [review, setReview] = useState<Review>(), [busy, setBusy] = useState('');
  const [error, setError] = useState(''), [note, setNote] = useState('');
  const [authoring, setAuthoring] = useState(false);
  const [development, setDevelopment] = useState<{ manifest: ExtensionManifest; trigger: HTMLButtonElement }>();
  const [libraryLocationOpen, setLibraryLocationOpen] = useState(false), [libraryRevision, setLibraryRevision] = useState(0), [coverRevision, setCoverRevision] = useState(0);
  const [pluginsOpen, setPluginsOpen] = useState(false), [pluginsBusy, setPluginsBusy] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    if (standalone) element?.show(); else element?.showModal();
    return () => element?.close();
  }, [standalone]);
  useEffect(() => {
    if (standalone) void studio.setExtensionWindowBusy?.(!!busy || pluginsBusy || authoring || libraryLocationOpen || !!development).catch(reason => setError(errorMessage(reason)));
  }, [standalone, busy, pluginsBusy, authoring, libraryLocationOpen, development]);
  useEffect(() => {
    if (!standalone) return;
    const unsubscribe = studio.onExtensionWindowCloseBlocked?.(() => setError('请先完成或取消扩展窗口中的操作，再关闭。'));
    return () => { unsubscribe?.(); void studio.setExtensionWindowBusy?.(false).catch(() => undefined); };
  }, [standalone]);
  const navigationRequest = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!navigation || navigation.request === navigationRequest.current || review || busy || pluginsBusy || authoring || libraryLocationOpen || development) return;
    navigationRequest.current = navigation.request;
    navigate('installed', navigation.packageId, '', true);
  }, [navigation, review, busy, pluginsBusy, authoring, libraryLocationOpen, development]);
  useEffect(() => {
    let active = true;
    setLoading(true); setCatalogError('');
    const load = async () => {
      if (!studio.extensionCatalog) throw new Error('此环境不能读取本机扩展库，请使用桌面编辑器。');
      const manifests = await studio.extensionCatalog();
      if (active) setCatalog(manifests);
    };
    void load().catch(reason => { if (active) { setCatalog([]); setCatalogError(errorMessage(reason)); } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [studio.extensionCatalog, libraryRevision]);
  useEffect(() => {
    if (review) { if (detailViewport.current) detailViewport.current.scrollTop = 0; reviewHeading.current?.focus(); }
  }, [review]);
  useEffect(() => {
    if (selection.id) { if (detailViewport.current) detailViewport.current.scrollTop = 0; detailBack.current?.focus({ preventScroll: true }); }
    else if (listViewport.current) listViewport.current.scrollTop = listScroll.current[section];
  }, [section, selection.id, selection.version]);

  const versions = useMemo(() => collectVersions(catalog), [catalog]);
  // Built-in resources have their own browser entry; keep all versions available for dependency and installed-package management.
  const catalogPackages = useMemo(() => [...versions.values()].map(items => items[0]).filter(item => item.id !== officialBasePackageId), [versions]);
  const installedById = useMemo(() => new Map(project.extensions?.installed.map(item => [item.id, item])), [project.extensions]);
  const capabilities = useExtensionCapabilities(project);
  const { query, kind: resourceFilter } = filters[section];
  const [legacyComponentPackages, setLegacyComponentPackages] = useState<Record<string, string[]>>({});
  useEffect(() => {
    if (section !== 'catalog' || !studio.extensionSource) return;
    let active = true;
    const selectedManifest = selection.id ? versions.get(selection.id)?.find(item => item.version === selection.version) ?? versions.get(selection.id)?.[0] : undefined;
    const candidates = [...new Map([...versions.values()].map(items => items[0]).concat(selectedManifest ? [selectedManifest] : []).map(item => [`${item.id}@${item.version}`, item])).values()]
      .filter(item => item.provides.some(resource => resource.kind === 'blueprint') && !Object.hasOwn(legacyComponentPackages, `${item.id}@${item.version}`));
    if (!candidates.length) return;
    void Promise.all(candidates.map(async item => {
      const key = `${item.id}@${item.version}`;
      try {
        const source = await studio.extensionSource!(item.id, item.version);
        const definitions = packageContents(source).resources.flatMap(resource => resource.kind === 'blueprint' && resource.graph.componentDefinition ? [resource.id] : []);
        return [key, definitions] as const;
      } catch { return [key, []] as const; }
    })).then(entries => { if (active) setLegacyComponentPackages(previous => ({ ...previous, ...Object.fromEntries(entries) })); });
    return () => { active = false; };
  }, [section, versions, studio.extensionSource, legacyComponentPackages, selection.id, selection.version]);
  const indexed = useMemo(() => {
    const all = section === 'catalog' ? catalogPackages : [...installedById.values()].map(item => item.manifest);
    return all.map(manifest => {
      const installed = installedById.get(manifest.id);
      const components = new Set([
        ...manifest.provides.flatMap(resource => resource.kind === 'component' ? [resource.id] : []),
        ...(installed?.version === manifest.version ? installed.resources.flatMap(resource => resource.kind === 'blueprint' && resource.baseline.componentDefinition ? [resource.id] : []) : []),
        ...(legacyComponentPackages[`${manifest.id}@${manifest.version}`] ?? []),
      ]);
      const blueprints = manifest.provides.filter(resource => resource.kind === 'blueprint' && !components.has(resource.id));
      const entries = section === 'installed' ? capabilities.byPackage.get(manifest.id) ?? [] : [];
      const text = [manifest.name, manifest.id, manifest.description, manifest.author, ...manifest.provides.map(resource => resource.name), ...entries.flatMap(extensionCapabilityKeywords)];
      return { manifest, components: [...components], blueprints, entries, text: text.join(' ').toLocaleLowerCase() };
    });
  }, [section, catalogPackages, installedById, legacyComponentPackages, capabilities]);
  const list = useMemo(() => {
    const terms = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
    return indexed.filter(({ manifest, components, blueprints, entries, text }) => (resourceFilter === 'all' || entries.some(entry => entry.kind === resourceFilter) || (resourceFilter === 'component' ? components.length > 0 : resourceFilter === 'blueprint' ? blueprints.length > 0
      : resourceFilter === 'asset' ? manifest.files.some(file => file.path !== extensionCoverPath) : manifest.provides.some(resource => resource.kind === resourceFilter)))
      && terms.every(term => text.includes(term)))
      .sort((first, second) => first.manifest.name.localeCompare(second.manifest.name, 'zh-CN') || first.manifest.id.localeCompare(second.manifest.id));
  }, [indexed, query, resourceFilter]);
  const available = versions.get(selection.id), installed = installedById.get(selection.id);
  const manifest = section === 'catalog' ? available?.find(item => item.version === selection.version) ?? available?.[0] : installed?.manifest;
  const browsing = !selection.id;
  useEffect(() => {
    if (!browsing || !focusCard) return;
    const card = listViewport.current?.querySelector<HTMLButtonElement>(`[data-extension-id="${CSS.escape(focusCard.id)}"]`);
    (card ?? searchInput.current)?.focus({ preventScroll: true });
    if (focusCard.reveal) card?.scrollIntoView({ block: 'nearest' });
    setFocusCard(undefined);
  }, [browsing, focusCard, list]);

  function navigate(next: Section, id = '', version = '', resetReturn = false) {
    closeMore();
    setPluginsOpen(false);
    if (id && (browsing || resetReturn)) returnTo.current = { section: next, id };
    setSection(next); setSelection({ id, version }); setReview(undefined); setNote(''); setError('');
  }
  function closeMore(restoreFocus = false) {
    if (!moreDisclosure.current?.open) return false;
    moreDisclosure.current.open = false;
    if (restoreFocus) moreSummary.current?.focus();
    return true;
  }
  function backToList() {
    const destination = returnTo.current;
    navigate(destination?.section ?? section);
    if (destination) setFocusCard({ id: destination.id, reveal: false });
  }
  function filterList(next: Partial<BrowserFilters>) {
    listScroll.current[section] = 0;
    if (listViewport.current) listViewport.current.scrollTop = 0;
    setFilters(previous => ({ ...previous, [section]: { ...previous[section], ...next } }));
  }
  const cancelReview = () => {
    setReview(undefined); setError('');
    requestAnimationFrame(() => {
      if (detailViewport.current) detailViewport.current.scrollTop = reviewScroll.current;
      reviewTrigger.current?.focus({ preventScroll: true });
    });
  };
  const run = async (label: string, operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setBusy(label); setError(''); setNote('');
    try { await operation(); } catch (reason) { setError(errorMessage(reason)); }
    finally { pending.current = false; setBusy(''); }
  };
  const showReview: ReviewAction = (command, title, confirm, source) => {
    reviewTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    reviewScroll.current = detailViewport.current?.scrollTop ?? 0;
    // Adding or updating reads the package's content; everything else works from what the work already holds.
    void run(source ? '读取扩展内容' : '核对影响', async () => {
      if (source && !studio.extensionSource) throw new Error('此环境不能读取本机扩展库，请使用桌面编辑器。');
      const content = source && await studio.extensionSource!(source.id, source.version);
      const plan = planExtension(project, command, content);
      setReview({ command, manifest: source, source: content, project, title, confirm, impacts: plan.impacts, problems: plan.problems, allowed: plan.canApply && plan.changed });
    });
  };
  const importSource = () => void run('读取本地扩展', async () => {
    if (!studio.addExtensionSource) throw new Error('请在桌面编辑器中选择本地扩展。');
    const added = await studio.addExtensionSource();
    if (!added) return;
    setCatalog(previous => [...previous.filter(item => item.id !== added.id || item.version !== added.version), added]);
    setCoverRevision(value => value + 1);
    setFilters(previous => ({ ...previous, catalog: { query: '', kind: 'all' } }));
    navigate('catalog'); setHighlighted(added.id); setFocusCard({ id: added.id, reveal: true });
    setNote(`已加入本机：${added.name} ${added.version}。点击扩展查看详情并添加到项目。`);
  });
  const mountReview = (mode: 'choose' | 'refresh' | 'release') => {
    if (!manifest || !studio.previewExtensionMount) return;
    reviewTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    reviewScroll.current = detailViewport.current?.scrollTop ?? 0;
    void run('检查开发包内容', async () => {
      const mount = await studio.previewExtensionMount!(project, manifest.id, mode);
      if (!mount) return;
      const bindings = Object.fromEntries(mount.source.manifest.bindings.flatMap(binding => installed?.bindings[binding.id] ? [[binding.id, installed.bindings[binding.id]]] : []));
      const command: ExtensionCommand = { kind: 'install', packageId: manifest.id, bindings };
      const plan = planExtension(project, command, mount.source, { release: mount.release, ...(mount.mode === 'development' ? { fingerprint: mount.fingerprint } : {}) });
      setReview({ command, manifest: mount.source.manifest, source: mount.source, mount, project,
        title: `${mount.mode === 'development' ? '采用开发快照' : '切回发行版本'}：${mount.source.manifest.name} v${mount.source.manifest.version}`,
        confirm: mount.relink ? '确认重新关联开发源' : mount.mode === 'development' ? '确认采用开发快照' : '确认切回发行版本', impacts: plan.impacts, problems: plan.problems, allowed: plan.canApply && (plan.changed || !!mount.relink) });
    });
  };
  const changeMountOptions = (command: ExtensionCommand) => {
    if (!review?.mount) return;
    const mount = review.mount;
    const plan = planExtension(review.project, command, mount.source, { release: mount.release, ...(mount.mode === 'development' ? { fingerprint: mount.fingerprint } : {}) });
    setReview({ ...review, command, impacts: plan.impacts, problems: plan.problems, allowed: plan.canApply && (plan.changed || !!mount.relink) });
  };
  const repairMedia = (packageId: string) => void run('补齐扩展素材', async () => {
    if (!studio.repairExtensionMedia) throw new Error('此环境不能从本机扩展补齐素材，请使用桌面编辑器。');
    const result = await studio.repairExtensionMedia(project, packageId);
    const versions = result.versions.map(version => `v${version}`).join('、');
    setNote(result.restored ? `已补齐 ${result.restored} 个素材文件（${versions}）。` : `扩展素材已齐全（${versions}）。`);
  });
  const apply = () => {
    if (!review?.allowed || project !== review.project || blockedReason) return;
    void run('应用扩展更改', async () => {
      const message = await onApply(review.command, review.manifest, review.mount ? { packageId: review.command.packageId, token: review.mount.token } : undefined);
      const removed = review.command.kind === 'remove' || review.command.kind === 'detach';
      if (removed) setExtensionMenuVisible(review.project.id, review.command.packageId, true);
      navigate(removed ? 'catalog' : 'installed', removed ? '' : review.command.packageId, '', true);
      if (removed) setFocusCard({ id: review.command.packageId, reveal: true });
      else requestAnimationFrame(() => {
        if (detailViewport.current) detailViewport.current.scrollTop = 0;
        detailBack.current?.focus({ preventScroll: true });
      });
      setNote(message || `${review.title}：已应用到当前项目，可撤销；尚未保存。`);
    });
  };
  const close = () => { if (!pending.current && !pluginsBusy && !authoring && !libraryLocationOpen && !development) onClose(); };
  const closeOrBack = () => {
    if (pending.current || pluginsBusy || authoring || libraryLocationOpen || development || closeMore(true)) return;
    if (pluginsOpen) { setPluginsOpen(false); moreSummary.current?.focus(); }
    else if (review) cancelReview(); else if (!browsing) backToList(); else close();
  };
  const openPlugins = () => {
    closeMore(true); setPluginsOpen(true); setReview(undefined); setError(''); setNote('');
  };
  const resetFilters = () => { filterList({ query: '', kind: 'all' }); searchInput.current?.focus(); };
  const catalogUnavailable = section === 'catalog' && (loading || !!catalogError);
  const retryCatalog = <button type="button" className="small-button" onClick={() => setLibraryRevision(previous => previous + 1)}>重新读取扩展库</button>;
  return createPortal(<dialog ref={dialog} className="dialog extension-manager" aria-label="扩展" aria-modal={!standalone}
    onPointerDown={event => { if (event.target instanceof Node && !moreDisclosure.current?.contains(event.target)) closeMore(); }}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (event.target === event.currentTarget) closeOrBack(); }} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); if (!event.repeat) closeOrBack(); }
      if (event.key === 'F5' || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
    }}>
    <div className="extension-header"><Puzzle size={21} aria-hidden="true" /><h2>扩展</h2><span className="extension-project-name" title={project.name}>{project.name}</span><button type="button" className="icon-button" aria-label="关闭扩展" title="关闭扩展" disabled={!!busy || pluginsBusy || authoring || libraryLocationOpen || !!development} onClick={close}><X size={18} /></button></div>
    {standalone && (blockedReason || canSave) && <div className={`extension-project-status${blockedReason ? ' needs-attention' : ''}`} aria-label="作品同步状态" role="status"><span>{blockedReason || '作品有未保存的修改。'}</span>{canSave && onSave && <button type="button" className="small-button" disabled={!!busy || pluginsBusy || authoring || libraryLocationOpen || !!development} onClick={() => void run('保存作品', async () => { setNote(await onSave()); })}>保存作品</button>}</div>}
    <div className="extension-toolbar" inert={!!review || !!busy || pluginsBusy || authoring || libraryLocationOpen || !!development}>
      <nav aria-label="扩展来源">{([['catalog', '本机可用'], ['installed', '本项目使用']] as const).map(([key, label]) => <button type="button" key={key} aria-label={label} aria-pressed={!pluginsOpen && section === key} onClick={() => navigate(key)}>{label}<span>{key === 'catalog' ? loading ? '…' : catalogError ? '—' : catalogPackages.length : installedById.size}</span></button>)}</nav>
      <div className="extension-toolbar-actions">
        <button type="button" className="primary small-button extension-import" hidden={pluginsOpen} disabled={!studio.addExtensionSource || loading} onClick={importSource}><FolderOpen size={15} />选择本地扩展…</button>
        <button type="button" className="small-button extension-author-open" hidden={pluginsOpen} onClick={() => setAuthoring(true)}><LayoutTemplate size={15} />制作扩展…</button>
        <details className="extension-more" ref={moreDisclosure}>
          <summary className="small-button" ref={moreSummary}>更多操作<ChevronDown size={14} aria-hidden="true" /></summary>
          <div className="extension-more-actions">
            {studio.openExtensionDirectory && <button type="button" onClick={() => { closeMore(true); void run('打开共享包目录', async () => { await studio.openExtensionDirectory!(); }); }}><FolderOpen size={15} />包目录…</button>}
            {studio.extensionLibraryLocation && <button type="button" className="extension-library-location-open" onClick={() => { closeMore(true); setLibraryLocationOpen(true); }}><Settings2 size={15} />包库设置…</button>}
            {studio.listEditorPlugins && <button type="button" aria-pressed={pluginsOpen} onClick={openPlugins}><Wrench size={15} />编辑器工具</button>}
          </div>
        </details>
      </div>
    </div>
    <div className="extension-workspace">
      {pluginsOpen && <EditorPluginBrowser project={project} studio={studio} blockedReason={blockedReason || (busy ? '请等待当前操作完成。' : '')} onBusyChange={setPluginsBusy} />}
      <section className="extension-browser" hidden={pluginsOpen || !browsing} inert={!!busy} aria-label="扩展列表">
        <div className="extension-browser-tools">
          <label className="extension-search"><Search size={16} aria-hidden="true" /><input ref={searchInput} type="search" aria-label="搜索扩展" placeholder={section === 'installed' ? '搜索扩展、节点、字段或模板' : '搜索扩展、包内内容或作者'} value={query} onChange={event => filterList({ query: event.target.value })} /></label>
          <div className="extension-filters" role="group" aria-label="扩展内容类型">{resourceFilters.map(filter => <button type="button" key={filter.kind} aria-pressed={resourceFilter === filter.kind} onClick={() => filterList({ kind: filter.kind })}>{filter.name}</button>)}</div>
        </div>
        <div className="extension-catalog-heading"><span role="status">{catalogUnavailable ? '' : query.trim() || resourceFilter !== 'all' ? `${list.length} / ${indexed.length} 个扩展` : `${list.length} 个扩展`}</span></div>
        <div ref={listViewport} className="extension-list" aria-busy={section === 'catalog' && loading} onScroll={event => { if (browsing) listScroll.current[section] = event.currentTarget.scrollTop; }}>
          {section === 'installed' && <ExtensionNativePanel project={project} />}
          {catalogUnavailable ? <section className="extension-empty"><Package size={28} aria-hidden="true" />{loading ? <h3>正在读取本机扩展…</h3> : <><h3>无法读取本机扩展库</h3><p role="alert">{catalogError}</p>{retryCatalog}{studio.extensionLibraryLocation && <button type="button" className="text-button" onClick={() => setLibraryLocationOpen(true)}>检查包库位置</button>}</>}</section> : list.length ? <div className="extension-card-grid">{list.map(({ manifest: item, components, blueprints }) => <ExtensionCard key={item.id} manifest={item} componentIds={components} blueprintIds={blueprints.map(resource => resource.id)} installed={installedById.get(item.id)} latest={versions.get(item.id)?.[0]} coverRevision={coverRevision} highlighted={highlighted === item.id} onOpen={() => { setHighlighted(''); navigate(section, item.id); }} />)}</div> : <section className="extension-empty"><Package size={32} aria-hidden="true" /><h3>{query.trim() || resourceFilter !== 'all' ? '没有匹配的扩展' : section === 'installed' ? project.runtimeExtensions?.length ? '本项目没有在用的普通扩展' : '本项目尚未添加扩展' : '本机暂无可用扩展'}</h3>
            {query.trim() || resourceFilter !== 'all' ? <button type="button" className="small-button" onClick={resetFilters}>清除筛选</button>
              : section === 'installed' ? <button type="button" className="small-button" onClick={() => navigate('catalog')}>浏览本机扩展</button> : studio.addExtensionSource && <button type="button" className="small-button" onClick={importSource}>从本地清单添加</button>}
          </section>}
        </div>
      </section>
      <main ref={detailViewport} className="extension-main" hidden={pluginsOpen || browsing} inert={!!busy}>
        <div className="extension-detail-navigation" hidden={!!review}><button ref={detailBack} type="button" className="extension-back" disabled={!!busy} onClick={backToList}><ChevronLeft size={16} />返回扩展列表</button><span>{section === 'catalog' ? '本机可用' : '本项目使用'} / {manifest?.name ?? '扩展详情'}</span></div>
        {review && <section className="extension-review" aria-label="影响预览">
          <button type="button" disabled={!!busy} className="extension-back" onClick={cancelReview}><ChevronLeft size={14} />返回详情</button>
          <h3 ref={reviewHeading} tabIndex={-1}>影响预览</h3><p className="extension-review-title">{review.title}</p>
          {review.mount && <ExtensionMountOptions project={review.project} preview={review.mount} command={review.command} onChange={changeMountOptions} />}
          {!!review.impacts.length && <ul className="extension-impact-list">{review.impacts.map((impact, index) => <li key={index}>{impact}</li>)}</ul>}
          {review.source && <SourceContents source={review.source} />}
          <ReviewThemeChange project={review.project} command={review.command} />
          {!!review.problems.length && <div className="extension-problems" role="alert"><strong>暂不能应用</strong><ul>{review.problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul></div>}
          {project !== review.project && <p role="alert" className="extension-error">工程已变化，请取消并重新核对。</p>}
          {!review.problems.length && !review.allowed && <p>没有需要保存的更改。</p>}
          <div className="extension-actions"><button type="button" disabled={!!busy} className="small-button" onClick={cancelReview}>取消</button><button type="button" className="primary" disabled={!!busy || !review.allowed || project !== review.project || !!blockedReason} onClick={apply}><Check size={15} />{review.confirm}</button></div>
        </section>}
        {/* The details stay in place under a preview, so the parameters and versions chosen there are still chosen after cancelling it. */}
        {manifest ? <ExtensionDetails key={`${section}/${manifest.id}/${manifest.version}`} hidden={!!review} project={project} manifest={manifest} installed={installed} legacyComponentIds={legacyComponentPackages[`${manifest.id}@${manifest.version}`] ?? []}
          versions={available ?? []} catalog={versions} section={section} capabilities={capabilities} busy={!!busy} selectVersion={version => navigate('catalog', manifest.id, version)}
          showInstalled={() => navigate('installed', manifest.id)} showDependency={(id, version) => navigate('catalog', id, version)} review={showReview} repairMedia={repairMedia} studio={studio} storageRevision={libraryRevision} coverRevision={coverRevision} createDevelopment={trigger => setDevelopment({ manifest: section === 'installed' ? installed?.development?.release ?? manifest : manifest, trigger })} mountReview={mountReview} />
          : !browsing && !review && <section className="extension-empty"><Package size={28} /><h3>{catalogUnavailable ? loading ? '正在读取本机扩展…' : '无法读取本机扩展库' : '此扩展当前不可用'}</h3>{section === 'catalog' && catalogError && <><p role="alert">{catalogError}</p>{retryCatalog}</>}<button type="button" className="small-button" onClick={backToList}>返回扩展列表</button></section>}
      </main>
    </div>
    {(busy || error || note) && <footer className="extension-feedback" aria-live="polite">{error ? <span className="extension-error" role="alert">{error}</span> : <span role="status">{busy ? `${busy}…` : note}</span>}</footer>}
    {authoring && <ExtensionAuthor project={project} studio={studio} blockedReason={blockedReason} onClose={() => setAuthoring(false)} />}
    {development && <ExtensionDevelopmentDialog manifest={development.manifest} studio={studio} returnFocus={development.trigger} onClose={() => setDevelopment(undefined)} />}
    {libraryLocationOpen && <ExtensionLibraryLocationDialog studio={studio} returnFocus={moreSummary.current} onClose={() => setLibraryLocationOpen(false)} onChanged={result => {
      setLibraryRevision(value => value + 1); setCoverRevision(value => value + 1); setError(''); setNote(`包库已切换到 ${result.directory}。旧目录继续保留。`);
    }} />}
  </dialog>, document.body);
}

function ExtensionCard({ manifest, componentIds = [], blueprintIds = [], installed, latest, coverRevision, highlighted, onOpen }: { manifest: ExtensionManifest; componentIds?: string[]; blueprintIds?: string[]; installed?: Installed; latest?: ExtensionManifest; coverRevision: number; highlighted: boolean; onOpen: () => void }) {
  const mediaCount = manifest.files.filter(file => file.path !== extensionCoverPath).length;
  const kinds = resourceFilters.filter(filter => filter.kind !== 'all' && filter.kind !== 'asset').flatMap(filter => {
    const count = filter.kind === 'component' ? componentIds.length : filter.kind === 'blueprint' ? blueprintIds.length : manifest.provides.filter(resource => resource.kind === filter.kind).length;
    return count ? [{ ...filter, count }] : [];
  });
  const onlyKind = kinds.length === 1 ? kinds[0].kind as keyof typeof resourceIcon : undefined;
  const Icon = onlyKind ? resourceIcon[onlyKind] : Package;
  const update = installed && !installed.development && latest && compareExtensionVersions(latest.version, installed.version) > 0;
  return <button type="button" className={`extension-card${highlighted ? ' extension-card-highlighted' : ''}`} data-extension-id={manifest.id} aria-label={manifest.name} onClick={onOpen}>
    <ExtensionCover manifest={manifest} revision={coverRevision} fallback={<Icon size={32} />} />
    <span className="extension-card-title"><strong>{manifest.name}</strong><span className="extension-card-version">v{manifest.version}</span>{installed && <span className={`extension-card-status${update ? ' has-update' : ''}`}>{update ? <ArrowUpCircle size={13} aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}{installed.development ? '开发快照' : update ? '可更新' : '已添加'}</span>}</span>
    <span className="extension-card-description">{manifest.description || '作者未填写介绍。'}</span>
    <span className="extension-card-kinds">{kinds.map(kind => <span key={kind.kind}>{kind.name} {kind.count}</span>)}{!!mediaCount && <span>随附素材 {mediaCount}</span>}</span>
    <span className="extension-card-footer"><span title={manifest.author}>{manifest.author}</span><span>查看详情<ChevronRight size={14} aria-hidden="true" /></span></span>
  </button>;
}

function SourceContents({ source }: { source: ExtensionSource }) {
  const contents = useMemo(() => packageContents(source), [source]);
  const themes = source.manifest.provides.flatMap(item => item.kind === 'theme' ? [item.slot] : []);
  const graphs = contents.resources.flatMap(resource => resource.kind === 'blueprint' ? [resource.graph] : []);
  const components = graphs.filter(graph => graph.componentDefinition);
  const componentIds = new Set(components.map(graph => graph.id));
  return <>{source.manifest.provides.map(item => {
    if (item.kind === 'theme') return <ExtensionThemeDetails key={item.id} project={source.project} slot={item.slot} setting={readThemeSetting(source.project.ui, item.slot)} />;
    if (item.kind === 'page') return <ExtensionPageContract key={item.id} project={source.project} {...item} content={() => selfContainedPage(source.project, item.scheme, item.slot)} />;
    if (item.kind === 'component' || item.kind === 'blueprint' && componentIds.has(item.id)) return null;
    if (item.kind === 'flowStyle') {
      const preset = source.project.ui.flowStyles?.find(style => style.id === item.id);
      return preset && <ExtensionFlowStyleDetails key={item.id} project={source.project} preset={preset} />;
    }
    if (item.kind === 'prefab') {
      const prefab = source.project.ui.prefabs?.find(candidate => candidate.id === item.id);
      return prefab && <ExtensionPrefabDetails key={item.id} prefab={prefab} />;
    }
    if (item.kind === 'gamePreset') {
      const preset = source.project.gamePresets?.find(candidate => candidate.id === item.id);
      return preset && <p className="extension-carried" key={item.id}>{preset.name}：{preset.description || '添加后可在剧本中插入此玩法。'}</p>;
    }
    return null;
  })}
    {components.map(graph => <ComponentResourceDetails key={graph.id} graph={graph} graphs={graphs} legacy={source.manifest.provides.some(item => item.kind === 'blueprint' && item.id === graph.id)} />)}
    {contents.resources.map(resource => resource.kind === 'animationPreset' && <p className="extension-carried" key={resource.id}>界面动画预设 · {resource.name} · {resource.content.duration} 秒 · {resource.content.tracks.length} 条轨道</p>)}
    {contents.resources.map(resource => resource.kind === 'clickPlan' && <p className="extension-carried" key={resource.id}>{resource.content.reusable ? '点击步骤预设' : '按钮专用步骤'} · {resource.name} · {resource.content.steps.length} 步</p>)}
    {!!themes.length && <p className="extension-carried">{themeScope(themes)}</p>}
    {source.manifest.provides.some(item => item.kind === 'flowStyle') && <p className="extension-carried">{flowStyleScope}</p>}
    {source.manifest.provides.some(item => item.kind === 'prefab') && <p className="extension-carried">{prefabScope}</p>}
    <ExtensionSources resources={contents.resources.map(resource => ({ ...resource, component: resource.kind === 'blueprint' && !!resource.graph.componentDefinition }))} /></>;
}

function ExtensionPrefabDetails({ prefab }: { prefab: UiPrefab }) {
  return <div className="extension-contract-body" aria-label={`预制体：${prefab.name}`} data-extension-prefab-preview={prefab.id}>
    <p><strong>{prefab.name}</strong> · 修订 {prefab.revision} · {prefab.components.length} 个控件 · {prefab.graphs.length} 个事件蓝图 · {prefab.animations.length} 段动画</p>
    {!!prefab.exposed.length && <p>公开属性：{prefab.exposed.map(field => field.name).join('、')}</p>}
    {!!prefab.bindings.length && <p>实例变量：{prefab.bindings.map(binding => `${binding.name}（${parameterKindNames[binding.type]}，${bindingAccessNames[binding.access]}）`).join('、')}</p>}
  </div>;
}

function ReviewThemeChange({ project, command }: { project: Project; command: ExtensionCommand }) {
  if (command.kind !== 'adopt' && command.kind !== 'restore') return null;
  const resource = project.extensions?.installed.find(item => item.id === command.packageId)?.resources.find(item => item.id === command.resourceId);
  if (resource?.kind !== 'theme') return null;
  const next = command.kind === 'restore' ? resource.previous : resource.local ?? resource.baseline;
  return next && <section className="extension-contract-body" aria-label={`${extensionThemeNames[resource.slot]}变更`}>
    <ExtensionThemeDetails project={project} slot={resource.slot} label="当前" setting={readThemeSetting(project.ui, resource.slot)} />
    <ExtensionThemeDetails project={project} slot={resource.slot} label={command.kind === 'restore' ? '恢复后' : '采用后'} setting={next} />
    <p>{themeScope([resource.slot])}</p>
  </section>;
}

function ExtensionDetails({ hidden, project, manifest, installed, legacyComponentIds = [], versions, catalog, section, capabilities, busy, selectVersion, showInstalled, showDependency, review, repairMedia, studio, storageRevision, coverRevision, createDevelopment, mountReview }: {
  capabilities: ExtensionCapabilityRegistry;
  hidden: boolean; project: Project; manifest: ExtensionManifest; installed?: Installed; legacyComponentIds?: string[]; versions: ExtensionManifest[]; catalog: Map<string, ExtensionManifest[]>; section: Section; busy: boolean;
  selectVersion: (version: string) => void; showInstalled: () => void; showDependency: (id: string, version: string) => void; review: ReviewAction; repairMedia: (packageId: string) => void; studio: StudioBridge; storageRevision: number; coverRevision: number; createDevelopment: (trigger: HTMLButtonElement) => void;
  mountReview: (mode: 'choose' | 'refresh' | 'release') => void;
}) {
  const [bindingChoices, setBindingChoices] = useState<Record<string, string>>({}), [incoming, setIncoming] = useState<string[]>([]);
  const [storageProblems, setStorageProblems] = useState(false), [developmentOpen, setDevelopmentOpen] = useState(false);
  const [menuError, setMenuError] = useState<string>();
  const isInstalled = section === 'installed', latest = versions[0], isUpdate = !!installed && compareExtensionVersions(manifest.version, installed.version) > 0;
  const sameVersion = installed?.version === manifest.version;
  const entries = isInstalled ? capabilities.byPackage.get(manifest.id) ?? [] : [];
  const counts = [
    ['蓝图节点', 'node'], ['对象组件', 'component'], ['玩法预设', 'gamePreset'], ['编辑页', 'editorPage'],
  ].flatMap(([label, kind]) => {
    const count = entries.filter(entry => entry.kind === kind).length;
    return count ? [`${label} ${count} 项`] : [];
  });
  const installedGraphs = isInstalled ? project.blueprints : installed?.resources.flatMap(resource => resource.kind === 'blueprint' ? [resource.baseline] : []) ?? [];
  const componentIds = new Set([...legacyComponentIds, ...manifest.provides.flatMap(resource => resource.kind === 'component' ? [resource.id] : []),
    ...(sameVersion ? installed!.resources.flatMap(resource => resource.kind === 'blueprint' && resource.baseline.componentDefinition ? [resource.id] : []) : [])]);
  const schemeId = project.ui.activeInstanceId ?? 'base';
  const schemeName = project.ui.instances?.find(scheme => scheme.id === schemeId)?.name ?? '基础界面';
  const modified = useMemo(() => new Set(installed?.resources.filter(resource => extensionResourceModified(project, manifest.id, resource.id)).map(resource => resource.id)), [project, manifest.id, installed]);
  const assetResources = installed?.resources.filter(resource => resource.kind === 'asset') ?? [];
  const assetVersions = [...new Set(assetResources.map(resource => resource.baselineVersion))].sort(compareExtensionVersions);
  // The catalog shows what the package offers; a work also shows what came along, and what an update would keep or replace.
  const listed = isInstalled && installed ? installed.resources.filter(resource => resource.kind !== 'asset' && resource.kind !== 'gamePage') : [
    ...manifest.provides,
    ...(installed?.resources.filter(resource => resource.kind !== 'page'
      && (modified.has(resource.id) || (resource.kind === 'animationPreset' || resource.kind === 'clickPlan') && sameVersion && resource.baselineVersion !== manifest.version)
      && !manifest.provides.some(item => item.id === resource.id)) ?? []),
  ];
  const carried = isInstalled ? assetResources.length : manifest.files.filter(file => file.path !== extensionCoverPath).length;
  const bindings = Object.fromEntries(manifest.bindings.map(binding => [binding.id, bindingChoices[binding.id] ?? installed?.bindings[binding.id] ?? '']));
  // A parameter not chosen yet is left out, so the preview names it instead of rejecting an empty choice.
  const chosenBindings = Object.fromEntries(Object.entries(bindings).filter(([, target]) => target));
  const retryIncoming = sameVersion && incoming.length > 0;
  const installTitle = !installed ? '添加到项目' : isUpdate ? '更新到此版本' : retryIncoming ? '采用选中的新版内容' : sameVersion ? '核对此版本' : '旧版本';
  const installAction = !isInstalled && <div className="extension-install"><button type="button" className="primary" disabled={busy || !!installed?.development || !!installed && !isUpdate && !sameVersion} onClick={() => review({ kind: 'install', packageId: manifest.id, ...(!sameVersion ? { bindings: chosenBindings, useIncoming: incoming } : retryIncoming ? { useIncoming: incoming } : {}) }, `${!installed ? '添加' : isUpdate ? '更新' : retryIncoming ? '替换选中的内容' : '核对'}：${manifest.name} v${manifest.version}`, !installed ? '确认添加' : isUpdate ? '确认更新' : retryIncoming ? '确认替换' : '确认核对', manifest)}><ArrowDownToLine size={15} />{installTitle}</button>
    {(!installed || isUpdate) && manifest.provides.some(resource => resource.kind === 'page' || resource.kind === 'theme') && <span>{isUpdate ? '保留本地修改，除非明确选择替换。' : '只添加内容，不会替换项目当前的界面或主题。'}</span>}</div>;
  const reviewSettings = !!(manifest.bindings.length || manifest.dependencies.length || installed && (isUpdate || sameVersion));
  return <section className="extension-detail" aria-label="扩展详情" hidden={hidden}>
    <header className="extension-detail-hero">
      <ExtensionCover manifest={manifest} revision={coverRevision} detail fallback={<Box size={38} />} />
      <div className="extension-detail-intro"><div className="extension-title-line"><h3>{manifest.name}</h3></div><p>{manifest.description || '作者未填写介绍。'}</p>
        <dl className="extension-metadata"><div><dt>{isInstalled ? '项目版本' : '本机版本'}</dt><dd>{!isInstalled && versions.length > 1 ? <select aria-label="本机版本" value={manifest.version} onChange={event => selectVersion(event.target.value)}>{versions.map(item => <option key={item.version}>{item.version}</option>)}</select> : `v${manifest.version}`}</dd></div>
          <div><dt>作者</dt><dd>{manifest.author}</dd></div><div className="extension-metadata-license"><dt>许可</dt><dd>{manifest.license}</dd></div></dl>
        {!isInstalled && installed?.development && <p className="extension-fact">本项目正在使用开发快照，请先进入已用版本详情预览并切回固定发行版本，再更新发行包。</p>}
        {!isInstalled && installed && <p className="extension-fact"><Check size={14} />本项目已使用 v{installed.version}<button type="button" onClick={showInstalled}>管理已用版本</button></p>}
        {isInstalled && latest && installed && !installed.development && compareExtensionVersions(latest.version, installed.version) > 0 && <p className="extension-fact"><ArrowUpCircle size={14} />本机有 v{latest.version}<button type="button" onClick={() => selectVersion(latest.version)}>查看更新</button></p>}
        {!reviewSettings && installAction}
      </div>
    </header>
    {!!entries.length && <section className="extension-section" aria-label="已安装扩展能力">
      <h4>已安装扩展能力</h4>
      <p>{counts.join(' · ')}</p>
      <label className="extension-overwrite"><input type="checkbox" checked={entries[0].visible} disabled={busy}
        onChange={event => setMenuError(setExtensionMenuVisible(project.id, manifest.id, event.currentTarget.checked))} />在添加菜单中显示</label>
      <p className="extension-carried">仅影响本机当前作品中这些能力的新增入口，不影响已有调用和组件实例。</p>
      {menuError && <p className="extension-error" role="alert">{menuError}</p>}
    </section>}
    <ExtensionPageGallery project={project} manifest={manifest} installed={isInstalled ? installed : undefined} studio={studio} revision={storageRevision + coverRevision} hidden={hidden} />
    {isInstalled && installed && <ExtensionAppearanceBundle project={project} installed={installed} busy={busy} onReview={review} />}
    <details className="extension-detail-disclosure extension-content-details" open={!manifest.provides.some(resource => resource.kind === 'page') || !isInstalled && !!installed && (isUpdate || sameVersion)}><summary>{isInstalled ? '内容与单项操作' : '包含内容与说明'} · {listed.length} 项</summary>
    <section className="extension-section">
      {isInstalled && listed.some(resource => resource.kind === 'page' || resource.kind === 'theme') && <p className="extension-carried">单项“恢复原”会还原该位置初次采用扩展前的项目内容。切换过多个扩展时，它不会退回上一套扩展；撤销刚才的整套替换请使用主窗口的“编辑 → 撤销”。</p>}
      <ul className="extension-resources">{listed.map(resource => {
        const managed = installed?.resources.find(item => item.id === resource.id);
        const entry = isInstalled && managed ? capabilities.byProjectId.get(managed.projectId) : undefined;
        const problem = isInstalled && managed ? capabilities.problems.get(managed.projectId) : undefined;
        const definition = sameVersion && managed?.kind === 'blueprint' && managed.baseline.componentDefinition ? managed.baseline : undefined;
        const componentGraph = isInstalled && definition ? installedGraphs.find(graph => graph.id === definition.id) : definition;
        const displayKind = resource.kind === 'component' || resource.kind === 'blueprint' && (componentIds.has(resource.id) || !!componentGraph) ? 'component' : resource.kind;
        const Icon = resourceIcon[displayKind];
        const adoption = resource.kind === 'page' && project.extensions?.adoptions.find(item => item.packageId === manifest.id && item.resourceId === resource.id && item.schemeId === schemeId);
        const baseline = managed?.baselineVersion;
        const theme = isInstalled && managed?.kind === 'theme' ? managed : undefined;
        const preset = isInstalled && managed?.kind === 'flowStyle' ? project.ui.flowStyles?.find(style => style.id === managed.projectId) : undefined;
        const animation = isInstalled && managed?.kind === 'animationPreset' ? project.ui.animationPresets?.find(item => item.id === managed.projectId) : undefined;
        const clickPlan = isInstalled && managed?.kind === 'clickPlan' ? project.ui.clickPlans?.find(item => item.id === managed.projectId) : undefined;
        const prefab = isInstalled && managed?.kind === 'prefab' ? project.ui.prefabs?.find(item => item.id === managed.projectId) : undefined;
        const themeActive = theme?.previous !== undefined;
        const slotName = resource.kind === 'page' ? pageName(resource.slot) : resource.kind === 'theme' ? extensionThemeNames[resource.slot] : '';
        return <li key={resource.id} data-extension-resource={resource.id}><Icon size={16} aria-hidden="true" /><div className="extension-resource-info"><strong>{resource.name}</strong><span>{slotName && slotName !== resource.name ? slotName : resourceName[displayKind]}{adoption && isInstalled && ` · ${schemeName}正在使用`}{theme && (themeActive ? ' · 正在使用' : ' · 未采用')}{modified.has(resource.id) && ` · 本地已改${baseline ? `（基准 v${baseline}）` : ''}`}</span>
          {entry && <span data-extension-capability={entry.kind}>{entry.name !== resource.name && `作品中为「${entry.name}」 · `}{entry.visible ? entry.kind === 'node' ? '可添加为蓝图节点' : entry.kind === 'component' ? '在对象的「添加组件」中选择' : '已显示新增入口' : '已隐藏新增入口'}</span>}
          {problem && <span className="extension-error">{problem}</span>}
          {isInstalled && resource.kind === 'blueprint' && !entry && !problem && !manifest.provides.some(item => item.id === resource.id) && <span>随附依赖</span>}
          {!isInstalled && resource.kind === 'editorPage' && <span>随扩展安装，可添加到编辑器顶部。</span>}
          {animation && <span>{animation.name === resource.name ? '' : `${animation.name} · `}{animation.duration} 秒 · {animation.tracks.length} 条轨道</span>}
          {clickPlan && <span>{clickPlan.reusable ? '可复用预设' : '按钮专用'} · {clickPlan.steps.length} 步 · {clickPlan.outputs?.length ?? 0} 项输出</span>}
          {theme && <span data-extension-theme-preview={theme.slot}>{themeValueSummary(project, theme.slot, themeActive ? readThemeSetting(project.ui, theme.slot) : theme.local ?? theme.baseline)}</span>}</div>
          {entry && <ExtensionCapabilityDetails entry={entry} />}
          {componentGraph && <div className="extension-resource-preview"><ComponentResourceDetails graph={componentGraph} graphs={installedGraphs} fields={entry?.kind === 'component' ? entry.fields : undefined} /></div>}
          {displayKind === 'component' && !componentGraph && !isInstalled && resource.kind === 'blueprint' && <span>此旧包按内部组件定义分类，仍保留原包清单与蓝图编号。</span>}
          {isInstalled && resource.kind === 'page' && <button type="button" className="small-button" disabled={busy} onClick={() => review({ kind: adoption ? 'restore' : 'adopt', packageId: manifest.id, resourceId: resource.id }, `${adoption ? '恢复原' : '用作'}${slotName} · ${schemeName}`, adoption ? '确认恢复' : '确认采用')}>{adoption ? <RotateCcw size={13} /> : <LayoutTemplate size={13} />}{adoption ? '恢复原' : '用作'}{slotName}</button>}
          {theme && <button type="button" className="small-button" disabled={busy} data-extension-theme-action={theme.slot} onClick={() => review({ kind: themeActive ? 'restore' : 'adopt', packageId: manifest.id, resourceId: theme.id }, `${themeActive ? '恢复原' : '采用'}${slotName} · 基础主题`, themeActive ? '确认恢复' : '确认采用')}>{themeActive ? <RotateCcw size={13} /> : <Palette size={13} />}{themeActive ? '恢复原' : '采用'}{slotName}</button>}
          {!isInstalled && (isUpdate && modified.has(resource.id) || sameVersion && baseline && baseline !== manifest.version) && <label className="extension-overwrite"><input type="checkbox" checked={incoming.includes(resource.id)} onChange={event => setIncoming(previous => event.target.checked ? [...previous, resource.id] : previous.filter(id => id !== resource.id))} />用新版替换本地修改</label>}
          {isInstalled && resource.kind === 'page' && 'baseline' in resource && <ExtensionPageContract project={project} {...resource} content={adoption ? () => adoptedPage(project, resource, adoption) : resource.local ?? resource.baseline} />}
          {preset && <div className="extension-resource-preview"><ExtensionFlowStyleDetails project={project} preset={preset} /></div>}
          {prefab && <div className="extension-resource-preview"><ExtensionPrefabDetails prefab={prefab} /></div>}
        </li>;
      })}</ul>
      {!!carried && <p className="extension-carried">{isInstalled ? `随内容引用了 ${carried} 项素材，可在资源管理器的「扩展包」中查看。` : `随附 ${carried} 个素材文件（图片、字体或声音），添加后从独立的共享包目录读取。`}</p>}
      {listed.some(resource => resource.kind === 'flowStyle') && <p className="extension-carried">{flowStyleScope}</p>}
      {listed.some(resource => resource.kind === 'prefab') && <p className="extension-carried">{prefabScope}</p>}
    </section>
    </details>
    {!!manifest.bindings.length && <section className="extension-section"><h4>作品参数绑定</h4><div className="extension-bindings">{manifest.bindings.map(binding => {
      const choices = project.variables.filter(variable => extensionBindingMatches(binding, variable)), typeName = parameterKindNames[binding.type];
      const target = choices.find(variable => variable.id === bindings[binding.id]);
      return <label key={binding.id}><span>{binding.name} · {typeName} · {bindingAccessNames[binding.access]}</span>{isInstalled || sameVersion ? <span>{target ? bindingTargetName(target) : '原参数不可用'}</span>
        : <select aria-label={`作品参数：${binding.name}`} value={target?.id ?? ''} onChange={event => setBindingChoices(previous => ({ ...previous, [binding.id]: event.target.value }))}><option value="">选择{typeName}参数…</option>{choices.map(variable => <option key={variable.id} value={variable.id}>{variable.persistent || variable.source ? bindingTargetName(variable) : variable.name}</option>)}</select>}
        {!isInstalled && !sameVersion && !choices.length && <span className="extension-error">作品里没有{binding.access === 'read' ? '可读取的' : '可写入的'}{typeName}参数。请先在「参数」中创建。</span>}</label>;
    })}</div></section>}
    {!!manifest.dependencies.length && <section className="extension-section"><h4>依赖的扩展</h4><ul className="extension-dependencies">{manifest.dependencies.map(dependency => {
      const dependencyRecord = project.extensions?.installed.find(record => record.id === dependency.id), source = catalog.get(dependency.id)?.find(item => item.version === dependency.version);
      return <li key={dependency.id}><span>{source?.name ?? dependencyRecord?.name ?? dependency.id} · v{dependency.version}</span>{dependencyRecord?.version === dependency.version ? <small>已满足</small> : source ? <button type="button" onClick={() => showDependency(dependency.id, dependency.version)}>查看依赖</button> : <small>缺少此版本</small>}</li>;
    })}</ul></section>}
    {reviewSettings && installAction}
    {isInstalled && installed && <ExtensionSources resources={installed.resources.map(resource => ({ ...resource, component: resource.kind === 'blueprint' && !!resource.baseline.componentDefinition }))} installed={installed} />}
    {isInstalled && installed && <details className="extension-detail-disclosure"><summary>管理已添加的内容{storageProblems && <small className="extension-error">扩展文件需要处理</small>}</summary>
      <ExtensionStoragePanel key={storageRevision} project={project} packageId={installed.id} version={installed.version} studio={studio} onProblems={setStorageProblems} />
      {!!assetResources.length && <div className="extension-media-repair"><p>仅补齐缺失的素材文件，不修改页面或工程数据；已损坏的文件不会覆盖。</p><p>所需扩展版本：{assetVersions.map(version => `v${version}`).join('、')}</p><button type="button" className="small-button" aria-label="补齐缺失素材" title="按每项素材的基准版本补齐缺失文件" disabled={busy} onClick={() => repairMedia(manifest.id)}><Files size={14} />补齐缺失素材</button></div>}
      <div className="extension-actions extension-removal"><button type="button" className="small-button" title="保留内容，停止跟随扩展更新" disabled={busy} onClick={() => review({ kind: 'detach', packageId: manifest.id }, `保留内容并解除关联：${manifest.name}`, '确认解除关联')}><Link2Off size={14} />解除关联</button>
        <button type="button" className="small-button" disabled={busy} onClick={() => review({ kind: 'remove', packageId: manifest.id }, `从项目移除：${manifest.name}`, '确认移除')}><Trash2 size={14} />移除扩展</button></div>
    </details>}
    {(!!studio.createExtensionDevelopment || !!studio.previewExtensionMount && isInstalled && !!installed) && <details className="extension-detail-disclosure" onToggle={event => setDevelopmentOpen(event.currentTarget.open)}>
      <summary>开发者选项{isInstalled && installed?.development && ' · 使用开发快照'}</summary>
      {developmentOpen && <>{studio.createExtensionDevelopment && <div className="extension-actions"><button type="button" className="small-button" disabled={busy || !versions.some(item => item.version === (isInstalled ? installed?.development?.release.version ?? manifest.version : manifest.version))} title="从本机固定发行版本的原始工程创建独立可编辑副本" onClick={event => createDevelopment(event.currentTarget)}><Files size={14} />创建开发副本…</button></div>}
        {isInstalled && installed && <ExtensionMountPanel project={project} packageId={installed.id} studio={studio} busy={busy} hidden={hidden} onPreview={mountReview} />}</>}
    </details>}
  </section>;
}
