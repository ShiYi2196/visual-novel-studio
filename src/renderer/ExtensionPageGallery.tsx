import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react';
import type { StudioBridge } from '../core/bridge';
import { errorMessage } from '../core/error-message';
import type { ExtensionSource } from '../core/extension-package';
import type { ExtensionManifest, InstalledExtension } from '../core/extension-state';
import { extensionInstalledPreviewPages, extensionMediaUrl, extensionPreviewData, extensionPreviewProject, extensionSourcePreviewPages, type ExtensionPreviewPage } from '../core/extension-preview';
import type { Project } from '../core/model';
import { previewUiLogic } from '../core/ui-logic-preview';
import { AssetPathContext } from './AssetPathContext';
import { UiFontFaces } from './UiAppearance';
import { UiLogicPreviewFrame } from './UiLogicPreviewFrame';

class PreviewBoundary extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: '' };
  static getDerivedStateFromError(reason: unknown) { return { error: errorMessage(reason) }; }
  render() {
    return this.state.error ? <div className="extension-page-unavailable" role="status"><ImageOff size={28} /><span>这张界面暂时无法预览。</span><small>{this.state.error}</small></div> : this.props.children;
  }
}

const noPreviewEvent = () => undefined;

function PageCanvas({ project, page, resolvePath }: { project: Project; page: ExtensionPreviewPage; resolvePath: (relative: string) => string }) {
  const container = useRef<HTMLDivElement>(null), [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(entries => {
      const bounds = entries[0]?.contentRect;
      if (bounds) setSize(previous => previous.width === bounds.width && previous.height === bounds.height ? previous : { width: bounds.width, height: bounds.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const sample = useMemo(() => extensionPreviewData(extensionPreviewProject(project, page), page), [project, page]);
  const staged = sample.project;
  const preview = useMemo(() => previewUiLogic(staged, page.content.components, `ui:${page.slot}`, {}, sample.events, { host: page.slot === 'say' || page.slot === 'choice' ? 'story' : 'title' }), [sample, page]);
  const previewProject = useMemo(() => ({ ...staged, playerDefaults: { ...staged.playerDefaults, ...preview.preferences } }), [staged, preview.preferences]);
  const assetUrl = useCallback((id?: string) => {
    const asset = staged.assets.find(item => item.id === id);
    return asset ? resolvePath(asset.path) : '';
  }, [staged.assets, resolvePath]);
  const scale = Math.min(size.width / staged.width, size.height / staged.height);
  return <div ref={container} className="extension-page-canvas" style={{ aspectRatio: `${staged.width} / ${staged.height}` }} aria-label={`${page.name}外观预览`}>
    <AssetPathContext.Provider value={resolvePath}><UiFontFaces project={staged} assetUrl={assetUrl} />
      {scale > 0 && <div inert className="extension-page-surface"><UiLogicPreviewFrame project={staged} previewProject={previewProject} preview={preview} assetUrl={assetUrl} scale={scale} keys={[]} background={page.content.settings.background ?? staged.ui.background} backgroundOpacity={page.content.settings.backgroundOpacity ?? 1} galleryUnlocks={preview.repeatPreview.galleryUnlocks} onEvent={noPreviewEvent} /></div>}
    </AssetPathContext.Provider>
  </div>;
}

export function ExtensionPageGallery({ project, manifest, installed, studio, revision, hidden }: {
  project: Project; manifest: ExtensionManifest; installed?: InstalledExtension; studio: StudioBridge; revision: number; hidden: boolean;
}) {
  const [loaded, setLoaded] = useState<{ key: string; source?: ExtensionSource; error?: string }>();
  const [selectedId, setSelectedId] = useState(''), [retry, setRetry] = useState(0);
  const key = `${manifest.id}:${manifest.version}:${revision}:${retry}`;
  const hasPages = manifest.provides.some(resource => resource.kind === 'page') || !!installed?.resources.some(resource => resource.kind === 'page');
  useEffect(() => {
    if (hidden || installed || !hasPages || loaded?.key === key) return;
    let active = true;
    const load = async () => {
      if (!studio.extensionSource) throw new Error('请在桌面编辑器中查看包内界面。');
      return studio.extensionSource(manifest.id, manifest.version);
    };
    void load().then(source => { if (active) setLoaded({ key, source }); }).catch(reason => { if (active) setLoaded({ key, error: errorMessage(reason) }); });
    return () => { active = false; };
  }, [hidden, installed, hasPages, key, studio.extensionSource, manifest.id, manifest.version]);
  const source = loaded?.key === key ? loaded.source : undefined;
  const error = loaded?.key === key ? loaded.error : undefined;
  const pages = useMemo(() => installed ? extensionInstalledPreviewPages(project, installed) : source ? extensionSourcePreviewPages(source) : [], [project, installed, source]);
  const index = Math.max(0, pages.findIndex(page => page.id === selectedId)), page = pages[index];
  const previewProject = installed ? project : source?.project;
  const resolvePath = useCallback((relative: string) => installed ? studio.assetUrl(relative) : extensionMediaUrl(manifest, relative), [installed, studio.assetUrl, manifest.id, manifest.version]);
  const move = (direction: number) => { if (pages.length) setSelectedId(pages[(index + direction + pages.length) % pages.length].id); };
  if (!hasPages) return null;
  return <section className="extension-page-gallery" aria-label="界面预览" onKeyDown={event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target instanceof HTMLSelectElement) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); move(event.key === 'ArrowLeft' ? -1 : 1); }
  }}>
    <header><h4>界面预览</h4><span>{installed ? '显示当前包内界面及本地修改' : '添加前先看看实际界面'}</span></header>
    {page ? <>
      <div className="extension-page-viewport" style={previewProject ? { maxWidth: `min(100%, calc(min(52vh, 480px) * ${previewProject.width / previewProject.height}))` } : undefined}>
        <PreviewBoundary key={`${key}:${page.id}:${installed ? 'installed' : 'source'}`}>
          {!hidden && <PageCanvas project={installed ? project : source!.project} page={page} resolvePath={resolvePath} />}
        </PreviewBoundary>
        {pages.length > 1 && <>
          <button type="button" className="extension-page-arrow extension-page-arrow-previous" aria-label="上一张界面" title="上一张界面（←）" onClick={() => move(-1)}><ChevronLeft size={23} aria-hidden /></button>
          <button type="button" className="extension-page-arrow extension-page-arrow-next" aria-label="下一张界面" title="下一张界面（→）" onClick={() => move(1)}><ChevronRight size={23} aria-hidden /></button>
        </>}
      </div>
      <div className="extension-page-navigation">
        <label><select aria-label="预览界面" value={page.id} onChange={event => setSelectedId(event.target.value)}>{pages.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><span aria-live="polite" aria-atomic="true"><span className="extension-preview-announcement">{page.name}，</span>{index + 1} / {pages.length}{page.adopted ? ' · 当前方案正在使用' : ''}</span></label>
      </div>
      <p>展示界面布局和素材；台词、选项、历史和存档等内容仅作预览示例，不会写入作品；音乐不会自动播放。</p>
    </> : <div className="extension-page-unavailable" role="status">{error ? <><ImageOff size={28} /><span>{error}</span><button type="button" className="small-button" onClick={() => setRetry(value => value + 1)}>重新读取预览</button></> : '正在读取界面预览…'}</div>}
  </section>;
}
