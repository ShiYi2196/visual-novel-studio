import { cloneData } from "../core/project-mutation";
import { selectBrowserAsset } from './resource-selection';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import type { OfficialBaseFocus } from './OfficialBaseContext';
import type { ContentFocus } from './ContentNavigation';
import { officialBaseBrowserId, officialBaseContentKey, officialBaseSourceKey, withOfficialBaseCatalog } from '../core/official-base-catalog';
import { useOfficialBaseSource } from './useOfficialBaseSource';
import { OfficialBaseDetails, OfficialBasePreview, OfficialBaseSummary } from './OfficialBaseDetails';
import { AudioLines, Bone, Boxes, ChevronDown, ChevronRight, Clapperboard, Copy, ExternalLink, FileCode2, Film, Folder, FolderOpen, FolderPlus, GitBranch, Image, LayoutGrid, List, Package, PanelsTopLeft, Puzzle, Search, SlidersHorizontal, Star, Type, Upload, UserRound, X, Plus, Pencil, Trash2, PanelBottomClose, PanelBottomOpen } from 'lucide-react';
import { type AssetCategory, type BlueprintGraph, type Project } from '../core/model';
import type { AssetImportOptions } from '../core/bridge';
import { assetCategories, assetCategoryNames, assetGroupPath, categoryAcceptsKind, folderCategory, projectAssetRootId, setAssetCategory } from '../core/asset-library';
import { canOrganizeContent, canRemoveContent, canRenameContent, contentKindNames, contentRemovalSelection, contentState, copyAssetSelection, createContentFolder, folderTrail, moveContentSelection, moveContentFolder, projectContent, removeContentSelection, renameContent, type ContentItem, type ContentKind, type DataTableTemplate, type UiPageContentView } from '../core/content-browser';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { IconButton } from './components';
import { ResourcePreviewDialog } from './AssetPicker';
import { useContentMarquee } from './useContentMarquee';
import type { ContentScope } from '../core/content-query';
import { contentPackageCatalog, contentResourceDestination, packageFolderTrail, packageItemFolders, queryContentPackages, type ContentSource } from '../core/content-packages';
import './content-browser-filters.css';
import './content-browser-packages.css';
import { ContentDeleteDialog } from './ContentDeleteDialog';
import { lazyWorkspace } from './lazy-workspace';
import { materializeUiBehaviorRouteNodes, needsUiBehaviorRouteProjection, parseUiComponentRouteProperty, uiComponentRouteSummary } from '../core/ui-behavior-graph';
import { useStoryAssetSession, writeStoryAssetDrag } from './story-asset-transfer';
import { contentListPage, contentPageSize } from './ContentListPage';
import { builtinUiPages } from '../core/ui-page-catalog';
import { pageSystemRoles } from '../core/ui-system-presenters';
import { assignedSystemRoles } from '../core/ui-system-page-settings';
import './content-browser-navigation.css';
import { ContentShareDialog, type ContentShareActions, type ContentShareMode } from './ContentShareDialog';
import type { ResourceContentLocation } from '../core/resource-sharing-bridge';
import { ContentFileLocation } from './ContentFileLocation';

const ContentPackageGraphPreview = lazyWorkspace('扩展蓝图预览', () => import('./ContentPackageGraphPreview').then(module => module.ContentPackageGraphPreview), 'overlay', props => props.onClose());

interface Props extends ContentShareActions {
  focus?: ContentFocus;
  officialFocus?: OfficialBaseFocus;
  onCopyOfficialResource?: (key: string, destinationFolderId?: string) => Promise<void>;
  project: Project; commit: Commit; open: boolean; onClose: () => void; assetUrl: AssetUrl;
  onOpen: (item: ContentItem, pageView?: UiPageContentView) => void; onImport: (options?: AssetImportOptions, spine?: boolean) => void;
  onDuplicateUiPage?: (id: string) => void;
  onRenameUiPage?: (id: string, name: string) => Promise<boolean>;
  onDropFiles: (transfer: DataTransfer, options: AssetImportOptions) => void;
  onActiveSelection?: (keys: string[]) => void;
  variant?: 'dock' | 'workspace' | 'window'; busy?: boolean;
  onCreateBlueprint: (kind: BlueprintGraph['kind'] | 'timeline', folderId?: string) => void;
  onCreateDataTable?: (template: DataTableTemplate, folderId?: string) => void;
  onRevealAsset?: (id: string) => Promise<void>;
  onLocateContent?: (key: string, reveal: boolean) => Promise<ResourceContentLocation | null>;
  onOpenExtension?: (packageId?: string) => void;
  onOpenWindow?: () => void;
  onDock?: () => void;
  contextRevision?: number;
}
const icons = { image: Image, audio: AudioLines, video: Film, font: Type, spine: Bone, script: FileCode2, blueprint: GitBranch, component: Puzzle, timeline: Clapperboard, character: UserRound, variable: SlidersHorizontal, parameterSet: SlidersHorizontal, dataTable: LayoutGrid, prefab: Package, uiPage: PanelsTopLeft, editorPage: LayoutGrid, gameRuntime: Puzzle };
const minimumTileSize = 96, maximumTileSize = 192, tileSizeStep = 16;
const blueprintChoices = [
  { kind: 'function', label: '通用蓝图', description: '编排可调用的逻辑流程' },
  { kind: 'effect', label: '演出蓝图', description: '用于剧本演出，可等待播完' },
  { kind: 'macro', label: '用户节点', description: '封装为节点，供其他蓝图复用' },
] as const;
const clampTileSize = (size: number) => Math.max(minimumTileSize, Math.min(maximumTileSize, Math.round(size / tileSizeStep) * tileSizeStep));
const readHeight = () => { try { return Number(localStorage.getItem('vns:content-height')) || 290; } catch { return 290; } };
const readTileSize = () => { try { return clampTileSize(Number(localStorage.getItem('vns:content-tile-size')) || 128); } catch { return 128; } };
const contentOrder = new Intl.Collator('zh-CN', { numeric: true });
const emptyFolders: NonNullable<Project['contentBrowser']>['folders'] = [];
const canCopyKey = (key: string) => /^(asset|folder|dataTable):/.test(key);

export function ContentBrowser(props: Props) {
  const session = useStoryAssetSession(props.project);
  return <ContentBrowserSession key={session} {...props} storyAssetSession={session} />;
}

function ContentBrowserSession({ project, commit, open, onClose, assetUrl, onOpen, onDuplicateUiPage, onRenameUiPage, onImport, onDropFiles, onCreateBlueprint, onCreateDataTable, onRevealAsset, onLocateContent, onExportResources, onInspectResourceShare, onImportResourceShare, onOpenExtension, onOpenWindow, onDock, contextRevision, variant = 'dock', busy, onActiveSelection, focus, officialFocus, onCopyOfficialResource, storyAssetSession }: Props & { storyAssetSession: string }) {
  const official = useOfficialBaseSource(open);
  const [officialExpanded, setOfficialExpanded] = useState(false), [officialPreview, setOfficialPreview] = useState<string>();
  const [officialCapability, setOfficialCapability] = useState<string>();
  const handledOfficialFocus = useRef<OfficialBaseFocus | undefined>(undefined);
  const handledContentFocus = useRef<ContentFocus | undefined>(undefined);
  const pendingFocus = useRef<{ key: string; folderId: string; source: ContentSource; packageId?: string } | undefined>(undefined);
  const [scope, setScope] = useState<ContentScope>('folder');
  const [source, setSource] = useState<ContentSource>('project');
  const [packageId, setPackageId] = useState('');
  const [packageFolderId, setPackageFolderId] = useState('');
  const [folderId, setFolderId] = useState('');
  const [query, setQuery] = useState('');
  const [kinds, setKinds] = useState<ContentKind[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [dropTarget, setDropTarget] = useState<string>();
  const [previewId, setPreviewId] = useState<string>();
  const [packageGraphPreview, setPackageGraphPreview] = useState<string>();
  const [sharing, setSharing] = useState<ContentShareMode>();
  const [mode, setMode] = useState<'grid' | 'list'>('grid');
  const [tileSize, setTileSize] = useState(readTileSize);
  const [sort, setSort] = useState<'name' | 'kind'>('name');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [compactPane, setCompactPane] = useState<'tree' | 'items' | 'details'>('items');
  const [pageChoice, setPageChoice] = useState({ view: '', index: 0 });
  const pageFocus = useRef<string | undefined>(undefined);
  const filtersRef = useRef<HTMLDivElement>(null);
  const filtersId = useId();
  const [selection, setSelection] = useState<string[]>([]);
  const [height, setHeight] = useState(readHeight);
  const [toolbarMenu, setToolbarMenu] = useState<'create' | 'import'>();
  const toolbarMenus = useRef<HTMLDivElement>(null);
  const createMenuId = useId(), importMenuId = useId();
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<{ kind: 'folder' | 'renameFolder' | 'rename'; value: string; folderId?: string }>();
  const [context, setContext] = useState<{ x: number; y: number }>();
  const [cut, setCut] = useState<string[]>([]);
  const [copied, setCopied] = useState<{ project: Project; keys: string[] }>();
  const [dialogError, setDialogError] = useState('');
  const [deleting, setDeleting] = useState<{ keys: string[]; parent?: string }>();
  const [deleteError, setDeleteError] = useState('');
  const confirmationBase = useRef<Project | number>(contextRevision ?? project);
  const confirmationVersion = contextRevision ?? project;
  const confirmationStale = (dialog || deleting) && confirmationBase.current !== confirmationVersion;
  const removal = useMemo(() => deleting && !confirmationStale ? contentRemovalSelection(project, deleting.keys) : undefined, [project, deleting, confirmationStale]);
  const resize = useRef<{ y: number; height: number } | undefined>(undefined);
  const anchor = useRef<string | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);
  const browserRef = useRef<HTMLElement>(null);
  const items = useMemo(() => open ? projectContent(project) : [], [open, project]);
  const catalog = useMemo<ReturnType<typeof contentPackageCatalog>>(() => open ? withOfficialBaseCatalog(contentPackageCatalog(project, items), official.source) : { items, packages: [], sources: new Map(), projectItems: [], graphPreviews: new Map() }, [open, items, project.extensions, project.contentBrowser, official.source]);
  const routeDetails = useMemo(() => {
    const details = new Map<string, string>();
    const describe = (key: string, graph: BlueprintGraph, readOnly: boolean) => {
      const count = Object.keys(graph.componentDefinition?.routes ?? {}).length;
      if (count && !graph.script) details.set(key, `页面逻辑 · ${count} 条页面功能接线 · ${readOnly ? '只读预览' : '双击打开蓝图编辑'}`);
    };
    if (open) {
      for (const graph of project.blueprints) describe('blueprint:' + graph.id, graph, false);
      for (const [key, preview] of catalog.graphPreviews) describe(key, preview.graph, true);
    }
    return details;
  }, [open, project.blueprints, catalog]);
  const presentItem = (item: ContentItem) => routeDetails.has(item.key) ? { ...item, detail: routeDetails.get(item.key)! } : item;
  const categories = useMemo(() => open ? assetCategories(project) : new Map<string, AssetCategory>(), [open, project]);
  const assetById = useMemo(() => new Map((open ? project.assets : []).map(asset => [asset.id, asset])), [open, project.assets]);
  const openItem = (item: ContentItem, pageView?: UiPageContentView) => {
    const builtinKey = officialBaseSourceKey(item.key);
    if (builtinKey) { setSelection([item.key]); setOfficialPreview(builtinKey); setCompactPane('items'); }
    else if (catalog.graphPreviews.has(item.key)) setPackageGraphPreview(item.key);
    else if (item.key.startsWith('asset:')) setPreviewId(item.id);
    else onOpen(item, pageView);
  };
  const folders = open ? project.contentBrowser?.folders ?? emptyFolders : emptyFolders;
  const assignments = project.contentBrowser?.assignments ?? {};
  const favorites = project.contentBrowser?.favorites ?? [];
  const packageView = scope === 'folder' && source === 'packages';
  const currentPackage = packageView ? catalog.packages.find(entry => entry.record.id === packageId) : undefined;
  const officialView = packageView && packageId === officialBaseBrowserId;
  const officialPackage = catalog.packages.find(entry => entry.record.id === officialBaseBrowserId);
  const extensionPackages = useMemo(() => catalog.packages.filter(entry => entry.record.id !== officialBaseBrowserId), [catalog.packages]);
  const packageTrail = packageFolderTrail(currentPackage, packageFolderId);
  const shownPackageGraph = useMemo(() => {
    const preview = packageGraphPreview ? catalog.graphPreviews.get(packageGraphPreview) : undefined;
    if (!preview?.graph.componentDefinition || preview.graph.script) return preview;
    const graph = needsUiBehaviorRouteProjection(preview.graph) ? materializeUiBehaviorRouteNodes(preview.graph) : preview.graph;
    return { ...preview, graph: { ...graph, nodes: graph.nodes.map(node => {
      const route = parseUiComponentRouteProperty(node);
      const name = route ? uiComponentRouteSummary(route, project) : node.type === 'getInput' ? graph.exposedInputs.find(pin => pin.id === node.properties.inputId)?.name : undefined;
      return name ? { ...node, name } : node;
    }) } };
  }, [packageGraphPreview, catalog, project]);
  const projectDestination = scope === 'folder' && source === 'project' ? folderId || undefined : undefined;
  const currentFolder = folders.find(folder => folder.id === folderId);
  const trail = folderTrail(project, folderId);
  const normalized = query.trim().toLocaleLowerCase();
  const searching = !!normalized;
  const searchText = useMemo(() => searching ? new Map(items.map(item => {
      const asset = item.key.startsWith('asset:') ? assetById.get(item.id) : undefined;
      return [item.key, `${item.name} ${item.callName ?? ''} ${routeDetails.get(item.key) ?? item.detail} ${asset?.sourcePath ?? ''} ${item.path ?? ''} ${contentKindNames[item.kind]} ${asset ? assetGroupPath(project, asset, categories.get(asset.id)) : folderTrail(project, assignments[item.key]).map(folder => folder.name).join('/')}`];
    })) : undefined, [searching, items, assetById, categories, project.contentBrowser, routeDetails]);
  const results = useMemo(() => open ? queryContentPackages(project, items, { kinds, query, scope, source, packageId, packageFolderId, folderId, searchText, catalog }) : { visible: [], matching: [], childFolders: [] }, [open, items, kinds, query, scope, source, packageId, packageFolderId, folderId, searchText, project.contentBrowser, catalog]);
  const visible = useMemo(() => results.visible.map(presentItem).sort((first, second) => (sort === 'kind' ? contentOrder.compare(contentKindNames[first.kind], contentKindNames[second.kind]) : 0) || contentOrder.compare(first.name, second.name)), [results, sort, routeDetails]);
  const byKey = useMemo(() => new Map([...catalog.items, ...(currentPackage?.items ?? [])].map(item => [item.key, item])), [catalog.items, currentPackage]);
  const selectionSet = useMemo(() => new Set(selection), [selection]);
  const selected = useMemo(() => selection.flatMap(key => byKey.get(key) ?? []), [byKey, selection]);
  const lastSelected = selected.at(-1), active = lastSelected && presentItem(lastSelected);
  const activeReadOnly = !!active?.readOnly;
  const activeOfficialKey = active && officialBaseSourceKey(active.key);
  const officialSelection = selected.some(item => !!officialBaseSourceKey(item.key)) || selection.includes('package:' + officialBaseBrowserId) || selected.length === 0 && officialView;
  const activePage = selection.length === 1 && active?.kind === 'uiPage' ? active : undefined;
  const selectedCapabilities = useMemo(() => activePage ? pageSystemRoles(project, activePage.id) : [], [project.ui.customPages, activePage?.id]);
  const selectedRoles = activePage && !activePage.id.startsWith('ui:') ? assignedSystemRoles(project, activePage.id) : selectedCapabilities;
  const availableRoles = selectedCapabilities.filter(role => !selectedRoles.includes(role));
  const canDuplicatePage = !!activePage && !!onDuplicateUiPage;
  const extensionSources = selected.length === 1 && active ? catalog.sources.get(active.key) ?? [] : [];
  const selectedAssets = selected.flatMap(item => item.key.startsWith('asset:') ? assetById.get(item.id) ?? [] : []);
  const selectedAssetKey = selection.at(-1);
  const browserAssetId = selectedAssetKey?.startsWith('asset:') && assetById.has(selectedAssetKey.slice(6)) ? selectedAssetKey.slice(6) : undefined;
  useEffect(() => {
    if (open && variant !== 'window') selectBrowserAsset(storyAssetSession, browserAssetId);
  }, [open, variant, storyAssetSession, browserAssetId]);
  const validSelectionKeys = useMemo(() => new Set([...items.filter(item => !item.readOnly).map(item => item.key), ...folders.map(folder => 'folder:' + folder.id)]), [items, folders]);
  const selectionSignature = JSON.stringify(open ? selection.filter(key => validSelectionKeys.has(key)) : []);
  useEffect(() => { onActiveSelection?.(JSON.parse(selectionSignature)); }, [selectionSignature, onActiveSelection]);
  useEffect(() => () => onActiveSelection?.([]), [onActiveSelection]);
  const selectedCategory = selectedAssets.length && selectedAssets.every(asset => categories.get(asset.id) === categories.get(selectedAssets[0].id)) ? categories.get(selectedAssets[0].id) : '';
  const matchingKeys = useMemo(() => new Set(results.matching.map(item => item.key)), [results.matching]);
  const packageCards = useMemo(() => packageView && !packageId ? extensionPackages.filter(entry => !normalized && !kinds.length || entry.items.some(item => matchingKeys.has(item.key)))
    .sort((first, second) => contentOrder.compare(first.record.name, second.record.name)) : [], [packageView, packageId, extensionPackages, normalized, kinds, matchingKeys]);
  const childFolders = useMemo(() => [...results.childFolders].sort((first, second) => contentOrder.compare(first.name, second.name)), [results.childFolders]);
  const folderKey = (id: string) => (packageView ? 'package-folder:' : 'folder:') + id;
  const selectableKeys = useMemo(() => [...packageCards.map(entry => 'package:' + entry.record.id), ...childFolders.map(folder => folderKey(folder.id)), ...visible.map(item => item.key)], [packageCards, childFolders, packageView, visible]);
  const viewKey = JSON.stringify([scope, source, packageId, packageFolderId, folderId, normalized, kinds, sort]);
  const page = contentListPage(pageChoice.view === viewKey ? pageChoice.index : 0, packageCards.length, childFolders.length, visible.length);
  const choosePage = (index: number) => setPageChoice({ view: viewKey, index });
  const kindCounts = useMemo(() => {
    const counts = new Map<ContentKind, number>();
    if (filtersOpen) for (const item of currentPackage?.items ?? catalog.items) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
    return counts;
  }, [filtersOpen, currentPackage, catalog.items]);
  const treeFolders = useMemo(() => folders.map(folder => ({ folder, trail: folderTrail(project, folder.id) })).map(item => ({ ...item, path: item.trail.map(parent => parent.name).join(' / ') })).sort((first, second) => contentOrder.compare(first.path, second.path)), [folders]);
  const parentFolders = useMemo(() => new Set(folders.map(folder => folder.parentId)), [folders]);
  const selectedFolder = folders.find(folder => selection.length === 1 && selection[0] === 'folder:' + folder.id);
  const selectedPackageFolder = childFolders.find(folder => packageView && selection.length === 1 && selection[0] === folderKey(folder.id));
  const selectedPackageCard = packageCards.find(entry => selection.length === 1 && selection[0] === 'package:' + entry.record.id);
  const editableSelection = selection.filter(key => key.startsWith('folder:') ? validSelectionKeys.has(key) : !!byKey.get(key) && canOrganizeContent(byKey.get(key)!));
  const removableSelection = editableSelection.filter(key => key.startsWith('folder:') || canRemoveContent(byKey.get(key)!));
  const marquee = useContentMarquee(selection, setSelection);
  const focusTile = (key: string) => {
    const card = marquee.surface.current?.querySelector<HTMLElement>(`[data-content-key="${CSS.escape(key)}"]`);
    card?.focus({ preventScroll: true }); card?.scrollIntoView({ block: 'nearest' });
  };
  useLayoutEffect(() => {
    setPageChoice(previous => previous.view === viewKey ? previous : { view: viewKey, index: 0 });
    if (marquee.surface.current) marquee.surface.current.scrollTop = 0;
    if (pageFocus.current) { focusTile(pageFocus.current); pageFocus.current = undefined; }
  }, [viewKey, page.index]);
  const minimumHeight = Math.min(190, window.innerHeight * 0.5);
  const safeHeight = Math.max(minimumHeight, Math.min(height, window.innerHeight * 0.5));

  useEffect(() => {
    if (!confirmationStale) return;
    setDialog(undefined); setDeleting(undefined); setDialogError(''); setDeleteError('');
    setNotice('作品内容已更新，请重新核对后操作。');
  }, [confirmationStale]);
  useEffect(() => {
    if (!filtersOpen) return;
    const close = (event: PointerEvent) => { if (!filtersRef.current?.contains(event.target as Node)) setFiltersOpen(false); };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [filtersOpen]);
  useEffect(() => {
    if (!toolbarMenu) return;
    const close = (event: PointerEvent) => { if (!toolbarMenus.current?.contains(event.target as Node)) setToolbarMenu(undefined); };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [toolbarMenu]);
  useEffect(() => { if (folderId && !currentFolder) setFolderId(''); }, [folderId, currentFolder]);
  useEffect(() => {
    if (!open || !packageId) return;
    const entry = catalog.packages.find(candidate => candidate.record.id === packageId);
    if (!entry && packageId !== officialBaseBrowserId) { setPackageId(''); setPackageFolderId(''); }
    else if (entry && packageFolderId && !entry.folders.has(packageFolderId)) setPackageFolderId('');
  }, [open, packageId, packageFolderId, catalog]);
  useEffect(() => { try { localStorage.setItem('vns:content-height', String(height)); } catch { /* Layout preference is optional. */ } }, [height]);
  useEffect(() => { try { localStorage.setItem('vns:content-tile-size', String(tileSize)); } catch { /* Layout preference is optional. */ } }, [tileSize]);
  useLayoutEffect(() => {
    const browser = browserRef.current, opener = document.activeElement;
    if (!open || !browser || variant === 'workspace') return;
    browser.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      if (variant === 'dock' && opener instanceof HTMLElement && opener !== document.body && opener.isConnected &&
        (active === document.body || browser.contains(active)) && !opener.closest('[hidden], [inert]') && opener.getClientRects().length) opener.focus({ preventScroll: true });
    };
  }, [open, variant]);
  useEffect(() => {
    const grid = marquee.surface.current;
    if (!open || !grid) return;
    const resizeTiles = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault(); event.stopPropagation();
      if (mode === 'grid' && event.deltaY) setTileSize(size => clampTileSize(size - Math.sign(event.deltaY) * tileSizeStep));
    };
    grid.addEventListener('wheel', resizeTiles, { passive: false });
    return () => grid.removeEventListener('wheel', resizeTiles);
  }, [open, mode]);
  useEffect(() => { setSelection([]); setContext(undefined); setDropTarget(undefined); setOfficialPreview(undefined); anchor.current = undefined; }, [scope, source, packageId, packageFolderId, folderId, query, kinds]);
  useEffect(() => { if (!context) return; const close = () => setContext(undefined); window.addEventListener('pointerdown', close); window.addEventListener('resize', close); return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('resize', close); }; }, [context]);
  const navigate = (id = '') => { setCompactPane('items'); setFolderId(id); setScope('folder'); setSource('project'); setPackageId(''); setPackageFolderId(''); setSelection([]); setNotice(''); setExpanded(previous => [...new Set([...previous, ...folderTrail(project, id).map(folder => folder.id)])]); };
  const navigatePackage = (id = '', folder = '') => { setCompactPane('items'); setFolderId(''); setScope('folder'); setSource('packages'); setPackageId(id); setPackageFolderId(folder); setSelection([]); setNotice(''); setOfficialPreview(undefined); setOfficialCapability(undefined); if (id === officialBaseBrowserId) setOfficialExpanded(true); };
  const locatePackageItem = (key: string) => {
    const origin = catalog.sources.get(key)?.[0];
    const entry = catalog.packages.find(item => item.record.id === origin?.id);
    const destination = entry?.locations.get(key);
    if (!entry || !destination) return false;
    pendingFocus.current = { key, folderId: destination, source: 'packages', packageId: entry.record.id };
    setKinds([]); setQuery(''); navigatePackage(entry.record.id, destination); setContext(undefined);
    return true;
  };
  const cancelledCommit = (result: unknown) => { if (result !== false) return false; setNotice('已取消操作，内容保持原样。'); return true; };
  useEffect(() => {
    if (!open || !officialFocus || handledOfficialFocus.current === officialFocus || !officialPackage) return;
    handledOfficialFocus.current = officialFocus;
    const key = officialFocus.key ? officialBaseContentKey(officialFocus.key) : undefined;
    const destination = key ? officialPackage.locations.get(key) : undefined;
    if (key && destination) pendingFocus.current = { key, folderId: destination, source: 'packages', packageId: officialBaseBrowserId };
    setQuery(''); setKinds([]); navigatePackage(officialBaseBrowserId, destination);
    setOfficialCapability(officialFocus.capability);
  }, [open, officialFocus, officialPackage]);
  useEffect(() => {
    if (!open || !focus || handledContentFocus.current === focus) return;
    const key = 'key' in focus ? focus.key : 'asset:' + focus.assetId;
    const destination = contentResourceDestination(project, catalog, key);
    if (!destination) return;
    handledContentFocus.current = focus;
    pendingFocus.current = destination;
    setKinds([]); setQuery(''); setContext(undefined);
    if (destination.source === 'packages') navigatePackage(destination.packageId, destination.folderId);
    else navigate(destination.folderId);
    setOfficialPreview(undefined); setOfficialCapability(undefined);
    setDialog(undefined); setPreviewId(undefined); setPackageGraphPreview(undefined);
  }, [focus, open, project, catalog]);
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || scope !== 'folder' || source !== pending.source || (pending.source === 'packages' ? packageId !== pending.packageId || packageFolderId !== pending.folderId : folderId !== pending.folderId) || query || kinds.length || !visible.some(item => item.key === pending.key)) return;
    const targetPage = Math.floor(selectableKeys.indexOf(pending.key) / contentPageSize);
    if (targetPage !== page.index) { choosePage(targetPage); return; }
    pendingFocus.current = undefined;
    setSelection([pending.key]); anchor.current = pending.key;
    const frame = requestAnimationFrame(() => focusTile(pending.key));
    return () => cancelAnimationFrame(frame);
  }, [focus, visible, scope, source, packageId, packageFolderId, folderId, query, kinds, selectableKeys, page.index]);
  const importOptions = (destination = projectDestination): AssetImportOptions => ({ folderId: destination ?? projectAssetRootId, category: folderCategory(project, destination) });
  const newDialog = (next: NonNullable<typeof dialog>) => { confirmationBase.current = confirmationVersion; setDialog(next); setDialogError(''); setToolbarMenu(undefined); };
  const createFolderInProject = () => { if (packageView) navigate(); newDialog({ kind: 'folder', value: '新文件夹' }); };
  const createBlueprintInProject = (kind: BlueprintGraph['kind'] | 'timeline') => { if (packageView) navigate(); onCreateBlueprint(kind, projectDestination); setToolbarMenu(undefined); };
  const createDataTableInProject = (template: DataTableTemplate) => {
    if (packageView) navigate();
    setToolbarMenu(undefined);
    onCreateDataTable?.(template, projectDestination);
  };
  const importToProject = (mode?: AssetImportOptions['mode'], spine?: boolean) => {
    setToolbarMenu(undefined);
    if (packageView) navigate();
    onImport({ ...importOptions(), ...(mode ? { mode } : {}) }, spine);
  };
  const moveSelection = (keys: string[], destination?: string, label = '移动资源到文件夹') => {
    const fromPackages = contentRemovalSelection(project, keys).items.some(item => catalog.sources.has(item.key));
    let count = 0;
    try {
      if (cancelledCommit(commit(label, draft => { count = moveContentSelection(draft, keys, destination); }))) return false;
      setNotice(`已${fromPackages ? '归档' : '移动'} ${count} 项${count < keys.length ? '，无法移动的项目留在原处' : '，可撤销'}${fromPackages ? '。仅改变本项目目录；扩展包来源与共享文件保持原样。' : ''}`);
      return true;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const drop = (event: DragEvent, destination?: string, target: ContentSource = packageView ? 'packages' : 'project') => {
    event.preventDefault(); event.stopPropagation();
    setDropTarget(undefined);
    if (busy) return;
    if (target === 'packages') { setNotice('扩展包分区用于浏览来源内容。请切换到“项目资源”导入或归档资源。'); return; }
    if (event.dataTransfer.types.includes('Files')) { onDropFiles(event.dataTransfer, importOptions(destination ?? projectAssetRootId)); return; }
    const movedFolder = event.dataTransfer.getData('application/vns-folder');
    if (movedFolder) {
      let moved = false;
      if (cancelledCommit(commit('移动内容文件夹', draft => { moved = moveContentFolder(draft, movedFolder, destination); }))) return;
      const hasPackageItems = contentRemovalSelection(project, ['folder:' + movedFolder]).items.some(item => catalog.sources.has(item.key));
      setNotice(moved ? `文件夹已移动${hasPackageItems ? '。包资源只调整本项目归档；扩展包来源与共享文件保持原样。' : ''}` : '无法移入自身、子文件夹或同名位置'); return;
    }
    try {
      const keys: unknown = JSON.parse(event.dataTransfer.getData('application/vns-content'));
      if (Array.isArray(keys) && keys.every(key => typeof key === 'string')) {
        moveSelection(keys, destination);
      }
    } catch { /* A foreign drop is not a project resource. */ }
  };
  const allowDrop = (event: DragEvent, destination?: string, target: ContentSource = packageView ? 'packages' : 'project') => {
    const files = event.dataTransfer.types.includes('Files');
    if (!files && !event.dataTransfer.types.includes('application/vns-content') && !event.dataTransfer.types.includes('application/vns-folder')) return;
    event.preventDefault(); event.stopPropagation();
    const allowed = !busy && target === 'project';
    event.dataTransfer.dropEffect = allowed ? files ? 'copy' : 'move' : 'none';
    if (files) setDropTarget(allowed ? destination ?? projectAssetRootId : undefined);
  };
  const selectKey = (key: string, event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    if (!event.shiftKey && !event.ctrlKey && !event.metaKey && selection.length === 1 && selection[0] === key) {
      if (variant === 'window') onActiveSelection?.(validSelectionKeys.has(key) ? [key] : []);
      else selectBrowserAsset(storyAssetSession, key.startsWith('asset:') && assetById.has(key.slice(6)) ? key.slice(6) : undefined);
    }
    if (event.shiftKey && anchor.current) {
      const from = selectableKeys.indexOf(anchor.current), to = selectableKeys.indexOf(key);
      if (from >= 0 && to >= 0) { const range = selectableKeys.slice(Math.min(from, to), Math.max(from, to) + 1); setSelection(previous => event.ctrlKey || event.metaKey ? [...new Set([...previous, ...range])] : range); return; }
    }
    setSelection(previous => event.ctrlKey || event.metaKey ? previous.includes(key) ? previous.filter(item => item !== key) : [...previous, key] : [key]);
    anchor.current = key;
  };
  const selectItem = (item: ContentItem, event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => selectKey(item.key, event);
  const toggleFavorites = () => { const keys = selected.filter(canOrganizeContent).map(item => item.key); if (keys.length) commit('收藏资源', draft => { const state = contentState(draft); const remove = keys.every(key => state.favorites.includes(key)); state.favorites = [...new Set(remove ? state.favorites.filter(key => !keys.includes(key)) : [...state.favorites, ...keys])]; }); };
  const renameSelection = () => { if (selectedFolder) newDialog({ kind: 'renameFolder', value: selectedFolder.name, folderId: selectedFolder.id }); else if (selection.length === 1 && active && canRenameContent(active)) newDialog({ kind: 'rename', value: active.name }); };
  const removeSelection = (keys = removableSelection, parent?: string) => {
    if (!keys.length || busy) return;
    confirmationBase.current = confirmationVersion;
    setDeleteError(''); setDeleting({ keys: [...keys], parent }); setContext(undefined);
  };
  const confirmRemoval = () => {
    if (!deleting || !removal || busy) return;
    try {
      if (cancelledCommit(commit('删除所选资源及文件夹内容', draft => removeContentSelection(draft, deleting.keys)))) { setDeleting(undefined); return; }
      if (deleting.parent !== undefined) navigate(deleting.parent);
      setNotice(`已删除 ${removal.items.length} 项资源${removal.folders.length ? `、${removal.folders.length} 个文件夹` : ''}，可撤销。`);
      setSelection([]); setDeleting(undefined);
    } catch (error) { setDeleteError(error instanceof Error ? error.message : String(error)); }
  };
  const copy = () => {
    const keys = selection.filter(canCopyKey);
    if (!keys.length) return;
    setCopied({ project: cloneData(project), keys }); setCut([]); setNotice(`已复制 ${keys.length} 项`);
  };
  const cutSelection = () => { if (editableSelection.length) { setCopied(undefined); setCut(editableSelection); setNotice(`已剪切 ${editableSelection.length} 项${packageView ? '，请在项目资源中粘贴；扩展包来源保持原样。' : ''}`); } };
  const locationKey = selectedPackageFolder ? 'package:' + packageId : selection[0];
  const locate = async (reveal: boolean) => {
    if (selection.length !== 1 || !locationKey) return;
    try {
      if (officialSelection) {
        if (reveal) await window.studio?.revealOfficialBase?.();
        setNotice('已打开内置包所在文件夹'); return;
      }
      if (onLocateContent) {
        const location = await onLocateContent(locationKey, reveal);
        if (!location) return;
        if (!reveal) await navigator.clipboard.writeText(location.file);
        setNotice(`${reveal ? '已打开所在位置' : '文件路径已复制'}${location.temporary ? ' · 尚未落盘，当前为临时副本' : location.modified ? ' · 已保存版本，修改尚未保存' : location.source === 'external' ? ' · 外部引用原文件' : location.source === 'extension' || selectedPackageFolder ? ' · 扩展包所在目录' : ''}${location.pendingFile ? ' · 保存后位置见资源详情' : ''}`);
      } else if (reveal && active?.key.startsWith('asset:')) await onRevealAsset?.(active.id);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const revealOfficial = async () => {
    try { await window.studio?.revealOfficialBase?.(); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const copyOfficialSelection = async () => {
    if (!activeOfficialKey || !onCopyOfficialResource || busy) return;
    try { await onCopyOfficialResource(activeOfficialKey, officialFocus?.destinationFolderId); setNotice('已复制到项目，依赖一同保留，可撤销。'); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const exportSelection = () => {
    if (officialSelection) { setNotice('先复制到项目，再导出可编辑的资源包。'); return; }
    const keys = selection.flatMap(key => {
      if (key.startsWith('package:')) return catalog.packages.find(entry => key === 'package:' + entry.record.id)?.items.map(item => item.key) ?? [];
      if (key.startsWith('package-folder:') && currentPackage) return currentPackage.items.filter(item => packageItemFolders(currentPackage, item.key).some(folder => packageFolderTrail(currentPackage, folder).some(entry => key === 'package-folder:' + entry.id))).map(item => item.key);
      return [key];
    });
    if (keys.length) setSharing({ kind: 'export', keys: [...new Set(keys)] });
  };
  const inspectShare = async () => {
    setToolbarMenu(undefined);
    try {
      const inspection = await onInspectResourceShare?.();
      if (inspection) { if (packageView) navigate(); setSharing({ kind: 'import', inspection, folderId: projectDestination }); }
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const paste = () => {
    if (busy) return;
    if (packageView) { setNotice('扩展包中不能粘贴新内容。请切换到“项目资源”，复制或归档到项目目录。'); return; }
    if (copied) {
      try { let keys: string[] = []; if (cancelledCommit(commit('粘贴复制的资源', draft => { keys = copyAssetSelection(draft, copied.project, copied.keys, projectDestination); }))) return; setSelection(keys); setNotice(`已粘贴 ${keys.length} 项，可撤销`); }
      catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
      return;
    }
    if (!cut.length) return;
    if (moveSelection(cut, projectDestination, '移动剪切的资源')) setCut([]);
  };
  const startDrag = (event: DragEvent, item: ContentItem) => {
    const keys = selection.includes(item.key) ? editableSelection : [item.key];
    setSelection(keys); event.dataTransfer.effectAllowed = 'copyMove';
    event.dataTransfer.setData('application/vns-content', JSON.stringify(keys));
    if (keys.length === 1 && item.kind !== 'uiPage' && item.kind !== 'parameterSet' && item.kind !== 'dataTable') {
      event.dataTransfer.setData(item.kind === 'prefab' ? 'application/vns-prefab' : item.kind === 'timeline' ? 'application/vns-timeline' : item.kind === 'blueprint' || item.kind === 'component' ? 'application/vns-blueprint' : item.kind === 'character' ? 'application/vns-character' : item.kind === 'variable' ? 'application/vns-variable' : 'application/vns-asset', item.id);
      if (item.kind === 'image' || item.kind === 'audio') writeStoryAssetDrag(event.dataTransfer, storyAssetSession, item.id);
    }
  };
  const submitDialog = () => {
    if (confirmationStale || busy) return;
    if (!dialog?.value.trim()) { setDialogError('请输入名称'); return; }
    if (dialog.kind === 'rename' && activePage && onRenameUiPage) {
      void onRenameUiPage(activePage.id, dialog.value.trim()).then(ok => { if (ok) setDialog(undefined); });
      return;
    }
    let success = true;
    try { if (cancelledCommit(commit(dialog.kind === 'folder' ? '新建内容文件夹' : '重命名内容', draft => {
      if (dialog.kind === 'folder') {
        const created = createContentFolder(draft, dialog.value, projectDestination);
        success = !!created;
      }
      else if (dialog.kind === 'rename' && active) renameContent(draft, active, dialog.value);
      else if (dialog.kind === 'renameFolder') {
        const state = contentState(draft), id = dialog.folderId ?? folderId, target = state.folders.find(folder => folder.id === id);
        const name = dialog.value.trim().slice(0, 80);
        if (target && !state.folders.some(folder => folder.id !== id && folder.parentId === target.parentId && folder.name === name)) target.name = name;
        else success = false;
      }
    }))) { setDialog(undefined); return; } } catch (error) { setDialogError(error instanceof Error ? error.message : String(error)); return; }
    if (success) { setDialog(undefined); setNotice('已更新，可使用撤销恢复'); } else setDialogError('此位置已有同名文件夹，或已达到文件夹数量上限');
  };
  const thumbnail = (item: ContentItem) => {
    const Icon = icons[item.kind];
    return item.assetId && (item.kind === 'image' || item.kind === 'character') ? <img src={assetUrl(item.assetId)} alt="" loading="lazy" /> : <Icon className="content-type-icon" size={48} strokeWidth={1.5} aria-hidden="true" />;
  };
  const itemLocation = (item: ContentItem) => {
    const asset = item.key.startsWith('asset:') ? assetById.get(item.id) : undefined;
    const archive = folderTrail(project, assignments[item.key]).map(folder => folder.name).join(' / ');
    const origins = catalog.sources.get(item.key);
    const entry = currentPackage ?? catalog.packages.find(candidate => candidate.record.id === origins?.[0]?.id);
    const location = entry && currentPackage && packageItemFolders(entry, item.key).includes(packageFolderId) ? packageFolderId : entry?.locations.get(item.key);
    const path = packageFolderTrail(entry, location).map(folder => folder.name).join(' / ');
    return origins?.length ? `扩展包 / ${origins.map(origin => origin.name).join('、')}${path ? ` / ${path}` : ''}${archive ? ` · 项目归档 / ${archive}` : ''}` : archive || (assignments[item.key] === projectAssetRootId ? '项目资源' : asset ? assetGroupPath(project, asset, categories.get(item.id)) : '');
  };
  const dropLabel = dropTarget === projectAssetRootId ? '项目资源' : folderTrail(project, dropTarget).map(folder => folder.name).join(' / ');
  if (!open) return null;
  return <section ref={browserRef} tabIndex={variant === 'workspace' ? undefined : -1} className={`content-browser ${variant === 'window' ? 'content-detached' : `content-${variant}`}`} aria-label="资源管理器" data-content-source={scope === 'folder' ? source : scope} data-content-package={packageView ? packageId : undefined} data-content-package-folder={packageView ? packageFolderId : undefined} inert={!!removal} style={{ '--content-tile-size': `${tileSize}px`, ...(variant === 'dock' ? { height: safeHeight } : {}) } as CSSProperties} onDragOver={event => allowDrop(event, projectDestination)} onDrop={event => drop(event, projectDestination)} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(undefined); }} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); if (officialPreview) { setOfficialPreview(undefined); return; } if (shownPackageGraph || previewId || marquee.cancel()) return; dialog ? setDialog(undefined) : context ? setContext(undefined) : filtersOpen ? setFiltersOpen(false) : toolbarMenu ? setToolbarMenu(undefined) : selection.length ? setSelection([]) : variant !== 'workspace' ? onClose() : undefined; }
    if (shownPackageGraph || previewId || officialPreview) return;
    if ((event.target as Element).closest('input, textarea, select, [contenteditable=true]')) return;
    if (event.key === 'F2') { event.preventDefault(); event.stopPropagation(); renameSelection(); }
    if (event.key === 'Delete') { event.preventDefault(); event.stopPropagation(); removeSelection(); }
    if ((event.ctrlKey || event.metaKey) && ['a', 'c', 'x', 'v'].includes(event.key.toLowerCase())) {
      event.preventDefault(); event.stopPropagation();
      if (event.key.toLowerCase() === 'a') setSelection(selectableKeys);
      else if (event.key.toLowerCase() === 'c') copy();
      else if (event.key.toLowerCase() === 'x') cutSelection();
      else paste();
    }
  }}>
    {variant === 'dock' && <div className="content-resizer" role="separator" aria-label="调整资源管理器高度" aria-orientation="horizontal" aria-valuenow={Math.round(safeHeight)} aria-valuemin={Math.round(minimumHeight)} aria-valuemax={Math.round(window.innerHeight * 0.5)} tabIndex={0}
      onPointerDown={event => { resize.current = { y: event.clientY, height: safeHeight }; event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={event => { if (resize.current) setHeight(Math.max(minimumHeight, Math.min(window.innerHeight * 0.5, resize.current.height + resize.current.y - event.clientY))); }}
      onPointerUp={() => { resize.current = undefined; }} onPointerCancel={() => { resize.current = undefined; }}
      onKeyDown={event => { if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); setHeight(Math.max(minimumHeight, Math.min(window.innerHeight * 0.5, safeHeight + (event.key === 'ArrowUp' ? 24 : -24)))); } }} />}
    <div className="content-toolbar">
      <strong><FolderOpen size={16} />资源管理器</strong>
      <div className="content-toolbar-menus" ref={toolbarMenus}>
        <div className="content-create"><button type="button" className="small-button" disabled={busy} aria-expanded={toolbarMenu === 'create'} aria-controls={toolbarMenu === 'create' ? createMenuId : undefined} onClick={() => setToolbarMenu(toolbarMenu === 'create' ? undefined : 'create')}><Plus size={14} />新建</button>{toolbarMenu === 'create' && <div className="content-create-menu content-new-menu" id={createMenuId} role="group" aria-label="新建资源">
          {packageView && <small className="content-create-note">新内容将添加到项目资源</small>}
          <button type="button" onClick={createFolderInProject}><FolderPlus size={14} />文件夹</button>
          <button type="button" onClick={() => createBlueprintInProject('timeline')}><Clapperboard size={14} />时间轴预设</button>
          {onCreateDataTable && <>
            <button type="button" disabled={busy} onClick={() => createDataTableInProject('blank')}><LayoutGrid size={14} />空白数据表</button>
            <button type="button" disabled={busy} onClick={() => createDataTableInProject('items')}><LayoutGrid size={14} />物品表</button>
          </>}
          {blueprintChoices.map(({ kind, label, description }) => <button type="button" key={kind} aria-label={label} aria-describedby={`${createMenuId}-${kind}`} onClick={() => createBlueprintInProject(kind)}><GitBranch size={14} /><span>{label}<small id={`${createMenuId}-${kind}`}>{description}</small></span></button>)}
        </div>}</div>
        <div className="content-create"><button type="button" className="small-button" disabled={busy} aria-expanded={toolbarMenu === 'import'} aria-controls={toolbarMenu === 'import' ? importMenuId : undefined} onClick={() => setToolbarMenu(toolbarMenu === 'import' ? undefined : 'import')}><Upload size={14} />导入<ChevronDown size={12} /></button>{toolbarMenu === 'import' && <div className="content-create-menu content-import-menu" id={importMenuId} role="group" aria-label="导入资源">
          <button type="button" disabled={busy} onClick={() => importToProject('files')}><Image size={14} />导入素材</button>
          <button type="button" disabled={busy} title="保留子文件夹" onClick={() => importToProject('folder')}><FolderPlus size={14} />导入文件夹</button>
          <button type="button" disabled={busy} onClick={() => importToProject(undefined, true)}><Bone size={14} />导入骨骼动画</button>
          {onInspectResourceShare && <button type="button" disabled={busy} onClick={() => void inspectShare()}><Package size={14} />导入资源包</button>}
        </div>}</div>
      </div>
      <div className="search content-search"><Search size={14} /><input ref={searchRef} aria-label="搜索资源和蓝图" placeholder="搜索名称、调用名…" value={query} onChange={event => { setCompactPane('items'); setQuery(event.target.value); }} />{query && <IconButton title="清空资源搜索" onClick={() => { setCompactPane('items'); setQuery(''); searchRef.current?.focus(); }}><X size={13} /></IconButton>}</div>
      <select className="content-scope" aria-label="资源显示范围" value={scope} onChange={event => { setScope(event.target.value as ContentScope); setCompactPane('items'); }}><option value="folder">{source === 'packages' && !packageId ? '在扩展包内' : '在文件夹内'}</option><option value="all">全部匹配</option><option value="favorites">收藏</option></select>
      <div className="content-filter-menu" ref={filtersRef}>
      <button type="button" className="small-button content-filter-toggle" title={kinds.length ? kinds.map(kind => contentKindNames[kind]).join('、') : '全部类型'} aria-label="类型筛选" aria-expanded={filtersOpen} aria-controls={filtersId} onClick={() => setFiltersOpen(!filtersOpen)}><SlidersHorizontal size={14} /><span>类型</span>{kinds.length > 0 && <span className="content-filter-count">{kinds.length}</span>}</button>
      <div id={filtersId} className="content-type-filters" hidden={!filtersOpen} role="group" aria-label="资源类型筛选（可多选）">
        <strong>资源类型 <small>可多选</small></strong>
        {(Object.entries(contentKindNames) as [ContentKind, string][]).filter(([kind]) => kind !== 'variable').map(([kind, label]) => {
          const Icon = icons[kind];
          return <label key={kind} className={kinds.includes(kind) ? 'active' : ''}><input type="checkbox" aria-label={`筛选${label}`} checked={kinds.includes(kind)} onChange={event => { const checked = event.target.checked; setCompactPane('items'); setKinds(previous => checked ? [...previous, kind] : previous.filter(value => value !== kind)); }} /><Icon size={14}/>{label}<small>{kindCounts.get(kind) ?? 0}</small></label>;
        })}
        <button type="button" className="text-button" disabled={!kinds.length} onClick={() => setKinds([])}>显示全部类型</button>
      </div></div>
      <select className="content-sort" aria-label="资源排序" title="资源排序" value={sort} onChange={event => setSort(event.target.value as typeof sort)}><option value="name">名称排序</option><option value="kind">类型排序</option></select>
      <div className="segmented"><IconButton title="缩略图视图" aria-pressed={mode === 'grid'} className={mode === 'grid' ? 'active' : ''} onClick={() => setMode('grid')}><LayoutGrid size={15} /></IconButton><IconButton title="列表视图" aria-pressed={mode === 'list'} className={mode === 'list' ? 'active' : ''} onClick={() => setMode('list')}><List size={15} /></IconButton></div>
      {onOpenWindow && <IconButton title="在独立资源窗口中打开（Ctrl+空格）" onClick={onOpenWindow}><ExternalLink size={17} /></IconButton>}
      {onDock && <IconButton title="停靠到主编辑器" onClick={onDock}><PanelBottomOpen size={17} /></IconButton>}
      {variant === 'dock' && <IconButton title={onOpenWindow ? '收起资源管理器' : '收起资源管理器（Ctrl+空格）'} onClick={onClose}><PanelBottomClose size={17} /></IconButton>}
      {variant === 'window' && <IconButton title="关闭独立资源窗口（Ctrl+空格）" onClick={onClose}><X size={17} /></IconButton>}
    </div>
    <nav className="content-compact-panes" aria-label="资源面板">{([['tree', '目录'], ['items', '资源列表'], ['details', '详情']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={compactPane === id} onClick={() => setCompactPane(id)}>{label}</button>)}</nav>
    <div className="content-body" data-content-pane={compactPane}>
      <nav className="content-tree" aria-label="资源文件夹">
        <button className={scope === 'favorites' ? 'active' : ''} onClick={() => { setScope('favorites'); setCompactPane('items'); }}><Star size={14} />收藏</button>
        <div className="content-tree-heading">项目资源</div>
        <button className={scope === 'folder' && source === 'project' && !folderId ? 'active' : ''} data-drop-target={dropTarget === projectAssetRootId || undefined} onClick={() => navigate()} onDragOver={event => allowDrop(event, undefined, 'project')} onDrop={event => drop(event, undefined, 'project')}><FolderOpen size={14} /><span>项目资源</span><small>{catalog.projectItems.length}</small></button>
        {treeFolders.filter(item => item.trail.slice(0, -1).every(parent => expanded.includes(parent.id))).map(({ folder, trail, path }) => <div className="content-folder-row" key={folder.id} style={{ paddingLeft: Math.min(6, trail.length - 1) * 12 }}>
          <button className="content-folder-disclosure" aria-label={`${expanded.includes(folder.id) ? '收起' : '展开'}文件夹 ${folder.name}`} aria-expanded={expanded.includes(folder.id)} disabled={!parentFolders.has(folder.id)} onClick={() => setExpanded(previous => previous.includes(folder.id) ? previous.filter(id => id !== folder.id) : [...previous, folder.id])}><ChevronRight size={12} /></button>
          <button draggable data-drop-target={dropTarget === folder.id || undefined} onDragStart={event => { event.dataTransfer.setData('application/vns-folder', folder.id); event.dataTransfer.effectAllowed = 'move'; }} onDragOver={event => allowDrop(event, folder.id, 'project')} onDrop={event => drop(event, folder.id, 'project')} className={scope === 'folder' && source === 'project' && folderId === folder.id ? 'active' : ''} onClick={() => navigate(folder.id)} title={path}>{scope === 'folder' && source === 'project' && folderId === folder.id ? <FolderOpen size={16} /> : <Folder size={16} />}<span>{folder.name}</span></button>
        </div>)}
        <div className="content-tree-heading">内置资源</div>
        <div className="content-builtin-tree"><div className="content-folder-row"><button type="button" className="content-folder-disclosure" aria-label={officialExpanded ? '折叠内置目录' : '展开内置目录'} aria-expanded={officialExpanded} onClick={() => setOfficialExpanded(previous => !previous)}><ChevronRight size={12} /></button><button type="button" className={`content-package-row content-builtin-root ${officialView && !packageFolderId ? 'active' : ''}`} data-content-package-id={officialBaseBrowserId} onClick={() => navigatePackage(officialBaseBrowserId)}><Boxes size={14} /><span>内置</span><small>{officialPackage?.items.length ?? '…'}</small></button></div>
          {officialExpanded && [...officialPackage?.folders.values() ?? []].map(folder => <button type="button" key={folder.id} className={`content-builtin-folder ${officialView && packageFolderId === folder.id ? 'active' : ''}`} data-builtin-folder={folder.name} onClick={() => navigatePackage(officialBaseBrowserId, folder.id)}><Folder size={14} /><span>{folder.name}</span><small>{officialPackage?.items.filter(item => officialPackage.locations.get(item.key) === folder.id).length}</small></button>)}
        </div>
        <div className="content-tree-heading">扩展包</div>
        <button className={packageView && !packageId ? 'active' : ''} onClick={() => navigatePackage()} onDragOver={event => allowDrop(event, undefined, 'packages')} onDrop={event => drop(event, undefined, 'packages')}><Package size={14} /><span>扩展包</span><small>{extensionPackages.length}</small></button>
        {[...extensionPackages].sort((first, second) => contentOrder.compare(first.record.name, second.record.name)).map(entry => <button key={entry.record.id} className={`content-package-row ${packageView && packageId === entry.record.id ? 'active' : ''}`} data-content-package-id={entry.record.id} onClick={() => navigatePackage(entry.record.id)} onDragOver={event => allowDrop(event, undefined, 'packages')} onDrop={event => drop(event, undefined, 'packages')} title={`${entry.record.name} · v${entry.record.version}\n${entry.items.length} 项资源；${entry.pages} 页界面、${entry.themes} 项基础主题、${entry.flowStyles} 项节点外观预设`}><Package size={14} /><span>{entry.record.name}</span><small>{entry.items.length}</small></button>)}
        {!extensionPackages.length && <small className="content-tree-empty">尚未安装扩展包</small>}
      </nav>
      <div className="content-main">
        <div className="content-breadcrumb" aria-label="资源位置">{scope !== 'folder' ? <><span>{scope === 'favorites' ? '收藏' : '全部匹配'}</span><small>项目资源、内置资源与扩展包</small></> : packageView ? <>{!officialView && <button onClick={() => navigatePackage()}>扩展包</button>}{currentPackage && <span>{!officialView && <ChevronRight size={12} />}<button aria-current={packageFolderId ? undefined : 'location'} onClick={() => navigatePackage(packageId)}>{currentPackage.record.name}</button></span>}{packageTrail.map(folder => <span key={folder.id}><ChevronRight size={12} /><button aria-current={folder.id === packageFolderId ? 'location' : undefined} onClick={() => navigatePackage(packageId, folder.id)}>{folder.name}</button></span>)}</> : <><button onClick={() => navigate()}>项目资源</button>{trail.map(folder => <span key={folder.id}><ChevronRight size={12} /><button onClick={() => navigate(folder.id)}>{folder.name}</button></span>)}</>}{(normalized || kinds.length > 0) && <small>{scope === 'folder' ? '保留文件夹结构' : '显示全部匹配资源'}</small>}<div className="spacer" />{currentFolder && scope === 'folder' && source === 'project' && <><IconButton title="重命名文件夹" onClick={() => newDialog({ kind: 'renameFolder', value: currentFolder.name })}><Pencil size={13} /></IconButton><IconButton title="删除文件夹及全部内容" onClick={() => removeSelection(['folder:' + folderId], currentFolder.parentId ?? '')}><Trash2 size={13} /></IconButton></>}</div>
        {packageView && <div className="content-package-info" role="note">{officialView ? <span>内置原件只读 · 复制到项目后编辑</span> : <><div><p>资源保留扩展包来源，可拖入蓝图使用。移到项目文件夹只调整本项目归档，不移动共享文件。</p>{currentPackage && !!(currentPackage.pages + currentPackage.components + currentPackage.themes + currentPackage.flowStyles) && <p>另提供 {currentPackage.pages} 页界面、{currentPackage.components} 个组件、{currentPackage.themes} 项基础主题、{currentPackage.flowStyles} 项节点外观预设，请在扩展详情中查看和采用。</p>}</div>{onOpenExtension && <button type="button" className="small-button" onClick={() => onOpenExtension(currentPackage?.record.id)}>{currentPackage ? '扩展详情' : '管理扩展'}</button>}</>}</div>}
        {officialPreview && official.source && <OfficialBasePreview source={official.source} resourceKey={officialPreview} onBack={() => { setOfficialPreview(undefined); if (active) requestAnimationFrame(() => focusTile(active.key)); }} />}
        {mode === 'list' && !officialPreview && <div className="content-list-heading" aria-hidden="true"><span /><span>名称</span><span>类型</span><span>位置 / 说明</span></div>}
        <div className={`content-items ${mode}`} hidden={!!officialPreview} ref={marquee.surface} tabIndex={0} {...marquee.events} aria-label="资源列表" onDragOver={event => allowDrop(event, projectDestination)} onDrop={event => drop(event, projectDestination)}
          onContextMenu={event => { event.preventDefault(); event.stopPropagation(); const key = (event.target as Element).closest<HTMLElement>('[data-content-key]')?.dataset.contentKey; if (key && !selection.includes(key)) setSelection([key]); setContext({ x: Math.min(event.clientX, window.innerWidth - 270), y: Math.min(event.clientY, window.innerHeight - Math.min(460, window.innerHeight - 16)) }); }}
          onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) || !selectableKeys.length) return;
            event.preventDefault(); event.stopPropagation();
            const columns = mode === 'list' ? 1 : getComputedStyle(event.currentTarget).gridTemplateColumns.trim().split(/\s+/).length;
            const focused = (event.target as HTMLElement).closest<HTMLElement>('[data-content-key]')?.dataset.contentKey ?? selection.at(-1);
            const from = focused ? selectableKeys.indexOf(focused) : page.start - 1;
            const index = event.key === 'Home' ? 0 : event.key === 'End' ? selectableKeys.length - 1 : Math.max(0, Math.min(selectableKeys.length - 1, from + ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key] ?? 0)));
            const key = selectableKeys[index], next = Math.floor(index / contentPageSize);
            selectKey(key, event);
            if (next !== page.index) { pageFocus.current = key; choosePage(next); } else focusTile(key);
          }}>
          {packageCards.slice(...page.packages).map(entry => {
            const key = `package:${entry.record.id}`, chosen = selection.includes(key), enter = () => navigatePackage(entry.record.id);
            return <button key={key} data-content-key={key} data-content-package-card={entry.record.id} className={`content-item content-package-card folder-item ${chosen ? 'selected' : ''}`} aria-pressed={chosen} onClick={event => selectKey(key, event)} onDoubleClick={enter} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); enter(); } }} title={`双击打开 ${entry.record.name}`}><div className="content-thumbnail"><Package className="content-type-icon" size={48} strokeWidth={1.5} aria-hidden="true" /></div><strong>{entry.record.name}</strong><small>扩展包</small>{mode === 'list' && <span className="content-list-detail">v{entry.record.version} · {entry.items.length} 项资源</span>}</button>;
          })}
          {childFolders.slice(...page.folders).map(folder => {
            const key = folderKey(folder.id), chosen = selection.includes(key), enter = () => packageView ? navigatePackage(packageId, folder.id) : navigate(folder.id);
            const location = (packageView ? packageFolderTrail(currentPackage, folder.id) : folderTrail(project, folder.id)).map(parent => parent.name).join(' / ');
            return <button key={key} data-content-key={key} data-content-virtual-folder={packageView || undefined} data-drop-target={!packageView && dropTarget === folder.id || undefined} className={`content-item folder-item ${chosen ? 'selected' : ''} ${cut.includes(key) ? 'cut' : ''}`} aria-pressed={chosen} draggable={!packageView} onDragStart={packageView ? undefined : event => { const keys = chosen ? editableSelection : [key]; setSelection(keys); event.dataTransfer.setData('application/vns-content', JSON.stringify(keys)); event.dataTransfer.effectAllowed = 'move'; }} onDragOver={packageView ? undefined : event => allowDrop(event, folder.id, 'project')} onDrop={packageView ? undefined : event => drop(event, folder.id, 'project')} onClick={event => selectKey(key, event)} onDoubleClick={enter} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); enter(); } }} title={`双击打开 ${folder.name}`}><div className="content-thumbnail"><Folder className="content-type-icon" size={48} strokeWidth={1.5} aria-hidden="true" /></div><strong>{folder.name}</strong><small>文件夹</small>{mode === 'list' && <span className="content-list-detail">{location}</span>}</button>;
          })}
          {visible.slice(...page.resources).map(item => {
            const location = itemLocation(item);
            const readOnly = !!item.readOnly;
            const draggable = canOrganizeContent(item);
            return <button key={item.key} data-content-key={item.key} data-content-from-package={catalog.sources.has(item.key) ? 'true' : undefined} data-content-read-only={readOnly || undefined} className={`content-item ${item.kind} ${selectionSet.has(item.key) ? 'selected' : ''} ${cut.includes(item.key) ? 'cut' : ''}`} aria-pressed={selectionSet.has(item.key)} draggable={draggable} onDragStart={draggable ? event => startDrag(event, item) : undefined} onClick={event => selectItem(item, event)} onDoubleClick={() => openItem(item)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); openItem(item); } }} title={`${item.name}\n${item.detail}\n${location}\n${readOnly ? '双击查看包内逻辑（只读）' : item.kind === 'uiPage' ? '双击打开界面设计；可拖入项目文件夹' : `双击打开；可拖入蓝图或舞台${item.kind === 'image' || item.kind === 'audio' ? '，也可拖到文本台词' : ''}`}`}><div className="content-thumbnail">{thumbnail(item)}{favorites.includes(item.key) && <Star className="content-favorite-mark" size={12} />}{catalog.sources.has(item.key) && <Package className="content-package-mark" size={12} aria-hidden="true" />}</div><strong>{item.name}</strong><small>{contentKindNames[item.kind]}{readOnly ? ' · 只读' : ''}</small>{mode === 'list' && <span className="content-list-detail">{location || item.detail}</span>}</button>;
          })}
          {marquee.box && <div className="content-marquee" aria-hidden="true" style={marquee.box} />}
          {!page.total && <div className="content-empty"><Search size={22} aria-hidden="true" /><strong role="status">{busy ? '正在处理资源…' : normalized || kinds.length ? '没有匹配的资源' : scope === 'favorites' ? '尚未收藏资源' : packageView ? currentPackage || extensionPackages.length ? '此处没有可浏览的素材或蓝图' : '尚未安装扩展包' : '此处还没有内容'}</strong>{!busy && <div className="content-empty-actions" onPointerDown={event => event.stopPropagation()}>{normalized || kinds.length ? <><button type="button" className="small-button" onClick={() => { setKinds([]); setQuery(''); searchRef.current?.focus(); }}>清除搜索和类型筛选</button>{scope !== 'all' && (scope === 'favorites' || results.matching.length > 0) && <button type="button" className="small-button" onClick={() => setScope('all')}>在全部资源中查找</button>}</> : scope === 'favorites' ? <button type="button" className="small-button" onClick={() => setScope('all')}>浏览全部资源</button> : packageView ? onOpenExtension && <button type="button" className="small-button" onClick={() => onOpenExtension(currentPackage?.record.id)}>{currentPackage ? '查看包内其他内容' : '浏览本机扩展'}</button> : null}</div>}</div>}
        </div>
      </div>
      <aside className="content-details" aria-label="资源预览">{activeOfficialKey && official.source ? <OfficialBaseDetails key={activeOfficialKey} source={official.source} resourceKey={activeOfficialKey} project={project} destinationFolderId={officialFocus?.destinationFolderId} busy={busy} onCopy={onCopyOfficialResource} onPreview={() => openItem(active!)} /> : officialSelection && !active ? <OfficialBaseSummary source={official.source} capability={officialCapability} error={official.error} retry={official.retry} reveal={() => void revealOfficial()} /> : active ? <>
        <div className={`content-preview ${active.kind}`} key={active.key}>{active.kind === 'audio' ? <audio controls preload="none" src={assetUrl(active.id)} /> : active.kind === 'video' ? <video controls preload="metadata" src={assetUrl(active.id)} /> : thumbnail(active)}</div>
        <strong title={active.name}>{selected.length > 1 ? `已选 ${selected.length} 项` : active.name}</strong><span>{active.detail}</span>
        {!!selectedRoles.length && <small data-system-page-detail>系统用途：{selectedRoles.map(role => builtinUiPages[role].name).join('、')}</small>}
        {!!availableRoles.length && <small>可用于：{availableRoles.map(role => builtinUiPages[role].name).join('、')}</small>}
        {extensionSources.map(entry => <small className="content-package-location" key={entry.id}>来自扩展：{entry.name} · {entry.version}{onOpenExtension && <button type="button" className="text-button" onClick={() => onOpenExtension(entry.id)}>扩展详情</button>}</small>)}
        {active.callName && <code className="content-call-name" title="文本调用名">@{active.callName}</code>}
        {selectedAssets.length === selected.length && <label className="content-move">分类<select aria-label="素材分类" value={selectedCategory ?? ''} onChange={event => commit('设置素材分类', draft => setAssetCategory(draft, selectedAssets.map(asset => asset.id), event.target.value as AssetCategory))}><option value="" disabled>多个分类</option>{(Object.entries(assetCategoryNames) as [AssetCategory, string][]).filter(([key]) => selectedAssets.every(asset => categoryAcceptsKind(key, asset.kind))).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>}
        <div className={`content-detail-actions${activePage ? ' content-page-actions' : ''}`}><button className="small-button" onClick={() => openItem(active)}>{activePage ? '设计' : activeReadOnly ? '只读预览' : '打开'}</button>{activePage && <><button type="button" className="small-button" onClick={() => openItem(activePage, 'events')}>事件图</button><button type="button" className="small-button" onClick={() => openItem(activePage, 'animation')}>动画</button></>}{canDuplicatePage && <IconButton title="复制界面蓝图" disabled={busy} onClick={() => onDuplicateUiPage?.(activePage!.id)}><Copy size={14} /></IconButton>}{canOrganizeContent(active) && <>{canRenameContent(active) && <IconButton title="重命名资源（F2）" disabled={selection.length !== 1} onClick={renameSelection}><Pencil size={14} /></IconButton>}<IconButton title={favorites.includes(active.key) ? '取消收藏' : '收藏资源'} aria-pressed={favorites.includes(active.key)} onClick={toggleFavorites}><Star size={14} /></IconButton></>}</div>
        {!activeReadOnly && selected.some(item => catalog.sources.has(item.key)) && <small className="content-package-archive-note">项目归档只调整本项目目录，不移动共享文件；资源仍可在扩展包中找到。修改内容前会提示。</small>}
         {selected.every(canOrganizeContent) && <label className="content-move">{selected.some(item => catalog.sources.has(item.key)) ? '项目归档' : '移动到'}<select aria-label="移动所选资源到文件夹" value={selected.every(item => (assignments[item.key] ?? projectAssetRootId) === (assignments[active.key] ?? projectAssetRootId)) ? assignments[active.key] === projectAssetRootId ? '' : assignments[active.key] ?? '' : '__mixed'} onChange={event => moveSelection(editableSelection, event.target.value || undefined)}><option value="">{selected.every(item => catalog.sources.has(item.key)) ? '仅在扩展包中显示' : '项目资源根目录'}</option><option value="__mixed" disabled>多个文件夹</option>{folders.map(folder => <option key={folder.id} value={folder.id}>{folderTrail(project, folder.id).map(f => f.name).join(' / ')}</option>)}</select></label>}
        {active.path && <small className="content-path" title={assetById.get(active.id)?.externalPath ?? active.path}>{assetById.get(active.id)?.externalPath ? '外部引用：' : '素材文件：'}{assetById.get(active.id)?.externalPath ?? active.path}</small>}
        {onLocateContent && selection.length === 1 && <ContentFileLocation resourceKey={active.key} revision={project} locate={onLocateContent} />}
      </> : packageView ? <div className="content-package-summary"><Package size={30} /><strong>{currentPackage?.record.name ?? '扩展包'}</strong>{currentPackage ? <><span>v{currentPackage.record.version} · {currentPackage.record.manifest.author}</span><p>{currentPackage.items.filter(item => item.key.startsWith('asset:')).length} 项素材 · {currentPackage.components} 个组件 · {currentPackage.items.filter(item => item.kind === 'blueprint').length} 张蓝图 · {currentPackage.items.filter(item => item.kind === 'timeline').length} 段时间轴预设 · {currentPackage.items.filter(item => item.kind === 'prefab').length} 个控件预制体</p><p>{currentPackage.pages} 页界面 · {currentPackage.themes} 项基础主题 · {currentPackage.flowStyles} 项节点外观预设</p>{currentPackage.record.manifest.description && <p>{currentPackage.record.manifest.description}</p>}<p>许可：{currentPackage.record.manifest.license}</p><code>{currentPackage.record.id}</code></> : <p>已安装 {extensionPackages.length} 个包，点击左侧包名浏览该包的资源。</p>}<p>双击组件可打开其实现；双击控件预制体可编辑和放置。界面、基础主题与节点外观预设在扩展详情中管理。</p>{onOpenExtension && <button type="button" className="small-button" onClick={() => onOpenExtension(currentPackage?.record.id)}>{currentPackage ? '扩展详情' : '管理扩展'}</button>}<p>新建、导入和粘贴新内容请到项目资源。包资源可以加入项目文件夹归档，来源保持原样。</p></div> : <><div className="content-detail-empty"><Boxes size={30} /><span>{selectedFolder?.name ?? (selection.length ? '已选 ' + selection.length + ' 项' : '选择资源查看预览')}</span><small>空白处拖动框选 · Ctrl / Shift 多选<br />右键操作 · Ctrl+X / V 移动<br />F2 改名 · Delete 删除 · 撤销恢复</small></div>{onLocateContent && selectedFolder && selection.length === 1 && <ContentFileLocation resourceKey={'folder:' + selectedFolder.id} revision={project} locate={onLocateContent} />}</>}</aside>
    </div>
    <div className="content-status"><span role="status">{busy ? '正在处理资源，请稍候…' : notice || `${visible.length} 项资源${childFolders.length ? ` · ${childFolders.length} 个文件夹` : ''}${packageCards.length ? ` · ${packageCards.length} 个扩展包` : ''}${selection.length ? ` · 已选 ${selection.length} 项` : ''}`}</span>{!busy && !notice && scope === 'folder' && !!normalized && results.matching.length > visible.length && <button type="button" className="text-button content-show-all-matches" onClick={() => setScope('all')}>显示全部 {results.matching.length} 个匹配</button>}{page.pages > 1 ? <nav className="content-page-controls" aria-label="资源分页"><button type="button" aria-label="上一页资源" disabled={!page.index} onClick={() => choosePage(page.index - 1)}>上一页</button><span aria-live="polite">{page.index + 1} / {page.pages}</span><button type="button" aria-label="下一页资源" disabled={page.index + 1 === page.pages} onClick={() => choosePage(page.index + 1)}>下一页</button></nav> : <span className="content-status-help">空白处框选 · 右键操作{mode === 'grid' ? ' · Ctrl+滚轮缩放' : ''}</span>}{mode === 'grid' && <label className="content-tile-size">缩略图<input type="range" aria-label="资源缩略图大小" min={minimumTileSize} max={maximumTileSize} step={tileSizeStep} value={tileSize} onChange={event => setTileSize(Number(event.target.value))} /></label>}</div>
    {context && <div className="content-context-menu" role="menu" aria-label="资源操作" style={{ left: Math.max(0, context.x), top: Math.max(8, context.y), maxHeight: 'calc(100vh - 16px)', overflowY: 'auto', width: 264 }} onPointerDown={event => event.stopPropagation()} onClick={() => setContext(undefined)}>
      <button role="menuitem" disabled={selection.length !== 1} onClick={() => selectedPackageFolder ? navigatePackage(packageId, selectedPackageFolder.id) : selectedPackageCard ? navigatePackage(selectedPackageCard.record.id) : selectedFolder ? navigate(selectedFolder.id) : active && openItem(active)}>打开<span>Enter</span></button>
      {activePage && <><button role="menuitem" onClick={() => openItem(activePage, 'events')}>打开事件图</button><button role="menuitem" onClick={() => openItem(activePage, 'animation')}>打开动画</button>{canDuplicatePage && <button role="menuitem" disabled={busy} onClick={() => onDuplicateUiPage?.(activePage.id)}>复制界面蓝图</button>}</>}
      <button role="menuitem" disabled={selection.length !== 1 || !(selectedFolder || active && canRenameContent(active))} onClick={renameSelection}>重命名<span>F2</span></button>
      <button role="menuitem" disabled={!selected.some(canOrganizeContent)} onClick={toggleFavorites}>收藏 / 取消收藏</button>
      {selection.length === 1 && !!extensionSources.length && <button role="menuitem" onClick={() => active && locatePackageItem(active.key)}>定位到扩展包目录</button>}
      <button role="menuitem" disabled={selection.length !== 1 || !onLocateContent && (!active?.key.startsWith('asset:') || !onRevealAsset)} onClick={() => void locate(true)}>在文件资源管理器中查看</button>
      <button role="menuitem" disabled={selection.length !== 1 || !onLocateContent || officialSelection} onClick={() => void locate(false)}>复制文件路径</button>
      {activeOfficialKey && <button role="menuitem" disabled={selection.length !== 1 || busy || !onCopyOfficialResource} onClick={() => void copyOfficialSelection()}>复制到项目</button>}
      {onExportResources && <button role="menuitem" disabled={!selection.length || busy || officialSelection} title={officialSelection ? '复制到项目后可导出资源包' : undefined} onClick={exportSelection}>导出资源包…</button>}
      <hr />
      <button role="menuitem" disabled={!selection.some(canCopyKey)} onClick={copy}>复制<span>Ctrl+C</span></button>
      <button role="menuitem" disabled={!editableSelection.length} onClick={cutSelection}>剪切<span>Ctrl+X</span></button>
      <button role="menuitem" disabled={!cut.length && !copied || !!busy || packageView} title={packageView ? '请切换到项目资源后粘贴' : undefined} onClick={paste}>粘贴到此处<span>Ctrl+V</span></button>
      <button role="menuitem" onClick={() => setSelection(selectableKeys)}>全选<span>Ctrl+A</span></button>
      <hr />
      {packageView && <small className="content-context-note">新内容请添加到项目资源；包资源的归档不移动共享文件。</small>}
      <button role="menuitem" disabled={packageView} title={packageView ? '请切换到项目资源后新建文件夹' : undefined} onClick={createFolderInProject}>新建文件夹</button>
      <button role="menuitem" className="danger-text" disabled={!removableSelection.length || !!busy} onClick={() => removeSelection()}>删除<span>Delete</span></button>
    </div>}
    {dropLabel && !busy && <div className="content-drop-target" role="status"><Upload size={14} /><span>导入到 {dropLabel}</span></div>}
    {previewId && assetById.has(previewId) && <ResourcePreviewDialog asset={assetById.get(previewId)!} assetUrl={assetUrl} onClose={() => setPreviewId(undefined)} />}
    {shownPackageGraph && <ContentPackageGraphPreview key={packageGraphPreview} preview={shownPackageGraph} onClose={() => setPackageGraphPreview(undefined)} />}
    {removal && <ContentDeleteDialog removal={removal} error={deleteError} onCancel={() => setDeleting(undefined)} onDelete={confirmRemoval} />}
    {sharing && <ContentShareDialog project={project} mode={sharing} onClose={() => setSharing(undefined)} onExportResources={onExportResources} onImportResourceShare={onImportResourceShare} />}
    {dialog && !confirmationStale && <div className="content-dialog-backdrop"><form className="content-dialog" role="dialog" aria-label={dialog.kind === 'folder' ? '新建文件夹' : '重命名'} onSubmit={event => { event.preventDefault(); submitDialog(); }}><strong>{dialog.kind === 'folder' ? '新建文件夹' : '重命名'}</strong><input autoFocus aria-label="内容名称" maxLength={dialog.kind === 'rename' ? 120 : 80} value={dialog.value} onFocus={event => event.target.select()} onChange={event => setDialog({ ...dialog, value: event.target.value })} />{dialogError && <p role="alert">{dialogError}</p>}<div><button type="button" className="small-button" onClick={() => setDialog(undefined)}>取消</button><button type="submit" className="primary" disabled={busy}>确定</button></div></form></div>}
  </section>;
}
