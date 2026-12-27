import { NumberInput } from './NumberInput';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, FileText, FolderOpen, Gamepad2, Palette, Play, Search, Settings2, Sparkles, X } from 'lucide-react';
import { projectSchema, type Project } from '../core/model';
import type { StudioBridge } from '../core/bridge';
import { PreviewModeSelect } from './PreviewControls';
import type { PreviewSettings } from './usePreviewPreferences';
import type { Commit } from './editor';
import { Field, IconButton, TargetSelect, ValueInput } from './components';
import { ExportSettingsPanel, type ExportSettingsEdits } from './ExportSettingsPanel';
import { AiSettings } from './AiSettings';
import { EditorAppearance } from './EditorAppearance';
import { UiThemeSettings } from './UiThemeSettings';
import type { OpenGameRuntime } from './game-runtime-navigation';
import './compact-parameters.css';
import './project-settings-author.css';
import { findSettingsTopics, type SettingsSection, type SettingsTopic } from './project-settings-navigation';

export type { SettingsSection } from './project-settings-navigation';

const settingsSections = [
  { id: 'project', label: '作品信息', Icon: FileText },
  { id: 'interface', label: '全局界面', Icon: Palette },
  { id: 'resources', label: '资源管理', Icon: FolderOpen },
  { id: 'play', label: '试玩设置', Icon: Play },
  { id: 'export', label: '游戏导出', Icon: ArrowDownToLine },
  { id: 'ai', label: 'AI 服务', Icon: Sparkles },
  { id: 'editor', label: '编辑器外观', Icon: Palette },
] as const;

const sectionLabel = (id: SettingsSection) => settingsSections.find(section => section.id === id)?.label;

export function ProjectSettings({ project, commit, themeProject = project, commitTheme = commit, previewSettings, playActive, selectedNodeId, onClose, onPreview, busy, initialSection = 'project', bridge, assetUrl, onExport, exportEdits, onOpenGameRuntime }: {
  project: Project; commit: Commit; previewSettings: PreviewSettings; playActive: boolean; selectedNodeId?: string;
  onClose: () => void; onPreview: () => void; busy: boolean;
  initialSection?: SettingsSection; bridge: StudioBridge; assetUrl: (id?: string) => string | undefined; onExport: (signingId?: string) => void;
  themeProject?: Project; commitTheme?: Commit;
  onOpenGameRuntime?: OpenGameRuntime;
  exportEdits: ExportSettingsEdits;
}) {
  const { values: { mode, entryId, variables: testVariables }, update } = previewSettings;
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const resourceDirectory = useRef<HTMLInputElement>(null);
  const returnFocus = useRef(document.activeElement as HTMLElement | null);
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [query, setQuery] = useState('');
  const [destination, setDestination] = useState<{ topic: SettingsTopic }>();
  const [exportReady, setExportReady] = useState(false);
  const [signingId, setSigningId] = useState<string>();
  const [exportStatus, setExportStatus] = useState('');
  const [resourceError, setResourceError] = useState('');
  const [resourceOpenError, setResourceOpenError] = useState('');
  const [resourceOpening, setResourceOpening] = useState(false);
  const resources = project.resourceSettings ?? { importMode: 'copy' as const, directory: 'assets', syncFolders: true };
  const results = findSettingsTopics(query);
  const changeSection = (next: SettingsSection) => { if (next !== 'resources') setResourceError(''); setSection(next); setQuery(''); };
  const locate = (topic: SettingsTopic) => { changeSection(topic.section); setDestination({ topic }); };
  const openResources = async () => {
    if (!bridge.openResourceDirectory || resourceOpening) return;
    setResourceOpening(true); setResourceOpenError('');
    try { await bridge.openResourceDirectory(project); }
    catch (error) { setResourceOpenError(error instanceof Error ? error.message : String(error)); }
    finally { setResourceOpening(false); }
  };
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true }); };
  }, []);
  useLayoutEffect(() => {
    const panel = content.current;
    if (!panel) return;
    if (!destination) { panel.scrollTop = 0; return; }
    const frame = requestAnimationFrame(() => {
      const target = panel.querySelector<HTMLElement>(destination.topic.selector) ?? panel.querySelector('h3');
      if (!target) return;
      if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [section, destination]);
  return createPortal(<dialog ref={dialog} className="project-settings-dialog" aria-label="作品设置" onCancel={event => { event.preventDefault(); if (query) { setQuery(''); search.current?.focus(); } else onClose(); }} onKeyDown={event => { if (event.key === 'F5' || event.key === 'F6') event.stopPropagation(); }}>
    <header><Settings2 size={18} /><h2>作品设置</h2><div className="spacer" /><IconButton title="关闭作品设置" onClick={onClose}><X size={18} /></IconButton></header>
    <div className="project-settings-find">
      <form role="search" onSubmit={event => { event.preventDefault(); if (results.length) locate(results[0]); }}>
        <Search size={16} aria-hidden="true" /><input ref={search} aria-label="查找作品设置" type="search" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (query && event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); setQuery(''); } }} placeholder="查找设置，例如：故事入口、导出文件位置" />
      </form>
      {query.trim() && <div className="project-settings-results"><p role="status">{results.length ? `找到 ${results.length} 项设置，选择后定位到原位置。` : '未找到匹配的设置。换个关键词，或使用下方分类。'}</p>
        {results.length > 0 && <ul aria-label="设置查找结果">{results.map(topic => <li key={topic.label}><button type="button" className="small-button" onClick={() => locate(topic)}>{topic.label}<small>{sectionLabel(topic.section)}</small></button></li>)}</ul>}
      </div>}
    </div>
    <div className="project-settings-body"><nav aria-label="设置分类">{settingsSections.map(({ id, label, Icon }) => <button key={id} type="button" className={section === id ? 'active' : ''} aria-pressed={section === id} onClick={() => { changeSection(id); setDestination(undefined); }}><Icon size={16} aria-hidden="true" />{label}</button>)}</nav>
      <section ref={content} className={'project-settings-content' + (['project', 'resources', 'play'].includes(section) ? ' compact-parameters' : '')}>
        {section === 'project' ? <><h3>作品信息</h3><p className="muted">作品名称、画面尺寸与故事入口。</p>
          <div className="compact-parameter-wide settings-project-name"><Field label="作品名称" layout="stacked"><input value={project.name} maxLength={120} onChange={event => commit('作品名称', draft => { draft.name = event.target.value; })} /></Field></div>
          <div className="field-row compact-parameter-grid">
          <Field label="版本"><input className="settings-project-version" value={project.version} maxLength={32} onChange={event => commit('作品版本', draft => { draft.version = event.target.value; })} /></Field>
          <Field label="画面宽度"><NumberInput className="settings-project-width" type="number" value={project.width} onChange={event => commit('画面宽度', draft => { draft.width = Number(event.target.value); })} /></Field><Field label="画面高度"><NumberInput className="settings-project-height" type="number" value={project.height} onChange={event => commit('画面高度', draft => { draft.height = Number(event.target.value); })} /></Field>
          </div>
          <Field label="故事入口" hint="玩家选择开始游戏时，首先播放这里。可以选择任意段落，不要求添加 @开始。"><TargetSelect project={project} label="故事入口" value={project.entryId} onChange={id => { if (id) commit('故事入口', draft => { draft.entryId = id; }); }} /></Field>
          <details className="ui-property-group"><summary>入口指令说明</summary><p className="test-state-note"><code>@入口：开始</code> 表示从名为「开始」的段落进入；冒号后的「开始」是段落名称，可以换成其他名称。<code>@开始</code> 只创建连接下一段的流程起点，用于整理蓝图或小章节入口。普通顺序剧情通常不用手写这两条指令。</p></details>
        </> : section === 'interface' ? <><h3>全局主题与玩家设置</h3><p className="muted">作为所有页面的默认值；页面和控件的独立设置优先。玩家已有的个人设置不会被覆盖。</p>
          {onOpenGameRuntime && <button type="button" data-project-game-runtime className="small-button" onClick={() => { onClose(); onOpenGameRuntime(); }}><Gamepad2 size={15} />打开游戏运行时常驻对象</button>}
          <UiThemeSettings project={themeProject} commit={commitTheme} assetUrl={assetUrl} /></> : section === 'resources' ? <><h3>资源管理</h3><p className="muted">决定新素材如何进入作品，以及保存时如何整理文件。</p>
          <Field label="素材导入方式"><select aria-label="素材导入方式" value={resources.importMode} onChange={event => commit('素材导入方式', draft => { draft.resourceSettings = { ...resources, importMode: event.target.value as 'copy' | 'reference' }; })}><option value="copy">复制到项目文件夹</option><option value="reference">引用原文件路径</option></select></Field>
          <div className="compact-parameter-wide"><Field label="项目资源文件夹" layout="stacked"><input ref={resourceDirectory} key={resources.directory} aria-label="项目资源文件夹" aria-invalid={!!resourceError} aria-describedby={resourceError ? 'project-resource-directory-error' : undefined} defaultValue={resources.directory} maxLength={120} onBlur={event => { const result = projectSchema.shape.resourceSettings.safeParse({ ...resources, directory: event.target.value.replaceAll('\\', '/') }); if (!result.success || !result.data) { setResourceError('请输入项目内的相对文件夹，例如 assets 或 resources/images。原设置尚未改变。'); return; } setResourceError(''); if (result.data.directory !== resources.directory) commit('项目资源文件夹', draft => { draft.resourceSettings = result.data; }); else event.target.value = resources.directory; }} /></Field></div>
          {resourceError && <div className="settings-inline-actions settings-resource-error"><p id="project-resource-directory-error" role="alert">{resourceError}</p><button type="button" className="small-button" onClick={() => { const input = resourceDirectory.current; if (input) { input.value = resources.directory; input.focus(); input.select(); } setResourceError(''); }}>恢复原文件夹</button></div>}
          <Field label="保存时同步素材文件夹"><input type="checkbox" checked={resources.syncFolders !== false} onChange={event => commit('同步素材文件夹', draft => { draft.resourceSettings = { ...resources, syncFolders: event.target.checked }; })} /></Field>
          <p className="muted">界面、参数集、蓝图等与素材共用此目录，按资源管理器文件夹保存。保存后同步移动和改名；内部版本放在 .studio 中。扩展原件与外部引用保留原位置。</p>
          {resources.syncFolders === false && <p className="muted">当前仅素材未启用目录同步，素材显示位置可能与实际文件不同。勾选后，下次保存按项目目录整理。</p>}
          {bridge.openResourceDirectory && <button type="button" className="small-button" disabled={resourceOpening} onClick={() => void openResources()}><FolderOpen size={15} />{resourceOpening ? '正在打开文件夹…' : resourceOpenError ? '重试打开项目资源文件夹' : '打开项目资源文件夹'}</button>}
          {resourceOpenError && <p role="alert" className="settings-resource-error">{resourceOpenError} 请确认工程已保存、资源位置可用，再重试。</p>}
        </> : section === 'export' ? <ExportSettingsPanel {...exportEdits} project={project} bridge={bridge} onReady={setExportReady} onSigning={setSigningId} onStatus={setExportStatus} /> : section === 'ai' ? <AiSettings bridge={bridge} /> : section === 'editor' ? <EditorAppearance /> : <><h3>试玩设置</h3>
          <p className="muted">「试玩本段」「从本句」「试玩互动」和「试玩探索」仅对本次试玩生效。按 F5 从本次起点重新运行。</p>
          <div className="settings-play-mode"><Field label="试玩方式" layout="inline"><PreviewModeSelect label="试玩方式" preferred={mode} onChange={mode => update({ mode })} /></Field></div>
          {playActive && <p className="muted">新的显示方式在下次开始试玩时生效。</p>}
          <Field label="从这里开始"><TargetSelect project={project} label="从这里开始" value={entryId} onChange={entryId => update({ entryId })} empty="默认启动流程（显示标题）" /></Field>
          <div className="settings-inline-actions"><button type="button" className="small-button" disabled={!selectedNodeId} onClick={() => update({ entryId: selectedNodeId })}>使用当前段落</button><button type="button" className="text-button" onClick={() => update({ entryId: undefined, variables: {} })}>恢复默认试玩设置</button></div>
          <details className="ui-property-group settings-test-states" open={Object.keys(testVariables).length > 0}><summary>测试初始状态{Object.keys(testVariables).length > 0 ? ` · 已调整 ${Object.keys(testVariables).length} 项` : ` · ${project.variables.length} 项`}</summary><div className="test-variables">{project.variables.length ? project.variables.map(variable => <Field key={variable.id} label={variable.name}><ValueInput label={variable.name} project={project} variable={variable} value={testVariables[variable.id] ?? variable.initial} onChange={value => update({ variables: { ...testVariables, [variable.id]: value } })} /></Field>) : <p className="muted">尚未创建状态，添加后可在这里指定测试值。</p>}</div></details>
          <p className="test-state-note">片段试玩从所选节点重新建立舞台。测试状态不会改写剧情中的初始值。</p>
        </>}
      </section>
    </div>
    <footer><span>{section === 'editor' ? '编辑器配色自动保存在本机。' : section === 'ai' ? 'AI 配置仅保存在本机，填写后请在此页保存。' : section === 'play' ? '试玩设置不改变发布的游戏。' : section === 'export' ? exportStatus || '正在准备导出设置…' : '设置随工程保存。完成只关闭此窗口。'}</span><div className="spacer" />{section === 'play' && <button type="button" className="small-button" disabled={busy} onClick={onPreview}><Play size={14} />开始试玩</button>}{section === 'export' && <button type="button" className="primary" disabled={busy || !exportReady} onClick={() => onExport(signingId)}><ArrowDownToLine size={14} />导出</button>}<button type="button" className={section === 'export' ? 'small-button' : 'primary'} onClick={onClose}>完成</button></footer>
  </dialog>, document.body);
}
