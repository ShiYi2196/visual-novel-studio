import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Check, ChevronLeft, ChevronRight, FilePlus2, FolderOpen, Play, Power, RefreshCw, Search, Square, Wrench } from 'lucide-react';
import type { StudioBridge } from '../core/bridge';
import type { Project } from '../core/model';
import { editorPluginCommandValues, type EditorPluginCommand, type EditorPluginInfo, type EditorPluginPreview, type EditorPluginValues } from '../core/editor-plugin-schema';
import { compareExtensionVersions } from '../core/extensions';
import { errorMessage } from '../core/error-message';
import { GamePresetAssetField, useGamePresetAssetUrl } from './GamePresetAssetField';
import { SharedColorInput } from './SharedColorPicker';
import './editor-plugins.css';

type FieldDrafts = Record<string, string | boolean>;
type Review = { preview: EditorPluginPreview; project: Project };
const resourceLabels = { asset: '素材', character: '角色', chapter: '章节', scene: '场景', node: '段落' } as const;

function pluginKey(info: EditorPluginInfo) { return `${info.manifest.id}@${info.manifest.version}`; }

function commandDrafts(command: EditorPluginCommand | undefined): FieldDrafts {
  return Object.fromEntries((command?.fields ?? []).map(field => [field.id, field.type === 'boolean' ? field.defaultValue ?? false : String(field.defaultValue ?? '')]));
}

function commandValues(command: EditorPluginCommand, drafts: FieldDrafts): EditorPluginValues {
  const values: EditorPluginValues = {};
  for (const field of command.fields) {
    const draft = drafts[field.id];
    if (field.type === 'number') {
      if (draft === undefined || draft === '') continue;
      const value = Number(draft);
      if (!Number.isFinite(value)) throw new Error(`请为「${field.label}」填写有效的数字。`);
      values[field.id] = value;
    } else if (field.type === 'boolean') values[field.id] = draft === true;
    else if (typeof draft === 'string' && (field.type !== 'select' || draft || field.options.some(option => option.value === ''))) values[field.id] = draft;
  }
  return values;
}

function ProposalContents({ review }: { review: Review }) {
  const [open, setOpen] = useState(false);
  const content = open ? review.preview.result.changes.map(change => {
    if (change.kind === 'renameResource') return `${resourceLabels[change.resource]}改名：${change.name}`;
    if (change.kind === 'setLineText') return `替换「${review.project.nodes.find(node => node.id === change.nodeId)?.name ?? change.nodeId}」中的台词：\n${change.text}`;
    if (change.kind === 'saveGamePreset') return `保存玩法预设：${change.preset.name}\n游戏页面：${review.project.ui.customPages.find(page => page.id === change.preset.pageId)?.name ?? change.preset.pageId}\n${change.preset.description ?? ''}\n\n填写内容与布局：\n${JSON.stringify(change.preset, null, 2)}`;
    return `新增章节：${change.name}\n\n` + change.passages.map(passage => `段落：${passage.name}\n` + passage.lines.map(line => {
      const speaker = line.speakerId && review.project.characters.find(character => character.id === line.speakerId)?.name;
      return (speaker ? speaker + '：' : '') + line.text;
    }).join('\n')).join('\n\n');
  }).join('\n\n────────\n\n') : '';
  return <details className="editor-plugin-proposal" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>查看提议内容（{review.preview.result.changes.length} 项）</summary>
    {open && <textarea aria-label="工具提议内容" value={content} readOnly rows={10} />}
  </details>;
}

export function EditorPluginBrowser({ project, studio, blockedReason, onBusyChange }: {
  project: Project;
  studio: StudioBridge;
  blockedReason: string;
  onBusyChange: (busy: boolean) => void;
}) {
  const assetUrl = useGamePresetAssetUrl(project);
  const [catalog, setCatalog] = useState<EditorPluginInfo[]>([]), [selection, setSelection] = useState(''), [query, setQuery] = useState('');
  const [commandId, setCommandId] = useState(''), [drafts, setDrafts] = useState<FieldDrafts>({});
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(''), [running, setRunning] = useState(false), [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState(''), [note, setNote] = useState(''), [catalogError, setCatalogError] = useState('');
  const [revision, setRevision] = useState(0), [review, setReview] = useState<Review>();
  const pending = useRef(false), executing = useRef(false), cancelled = useRef(false), alive = useRef(true), generation = useRef(0), currentProject = useRef(project);
  const reviewHeading = useRef<HTMLHeadingElement>(null), detailHeading = useRef<HTMLHeadingElement>(null), currentCancel = useRef(studio.cancelEditorPlugin);
  currentProject.current = project;
  currentCancel.current = studio.cancelEditorPlugin;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false; generation.current++;
      if (executing.current) void currentCancel.current?.().catch(() => undefined);
      onBusyChange(false);
    };
  }, [onBusyChange]);
  useEffect(() => {
    const current = ++generation.current;
    if (!studio.listEditorPlugins || pending.current) return;
    setLoading(true); setCatalogError('');
    void studio.listEditorPlugins().then(next => {
      if (current !== generation.current || !alive.current) return;
      setCatalog(next);
    }).catch(reason => {
      if (current !== generation.current || !alive.current) return;
      setCatalog([]); setReview(undefined); setCatalogError(errorMessage(reason));
    }).finally(() => { if (current === generation.current && alive.current) setLoading(false); });
    return () => { generation.current++; };
  }, [studio.listEditorPlugins, revision]);
  useEffect(() => {
    const refresh = () => { if (!pending.current) setRevision(value => value + 1); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  useEffect(() => {
    if (review && review.project !== project) {
      setReview(undefined); setNote('作品已变化，旧预览已失效。请重新运行工具。');
    }
  }, [project, review]);
  useEffect(() => {
    if (!review) return;
    const source = catalog.find(item => item.manifest.id === review.preview.pluginId && item.fingerprint === review.preview.fingerprint);
    if (source?.enabled && !source.problem) return;
    setReview(undefined); setNote('工具已停用或文件已变化，旧预览已失效。请检查后重新运行。');
  }, [catalog, review]);
  useEffect(() => { if (review) reviewHeading.current?.focus(); }, [review]);
  useEffect(() => { if (selection) detailHeading.current?.focus({ preventScroll: true }); }, [selection]);

  const selected = catalog.find(item => pluginKey(item) === selection);
  const command = selected?.manifest.commands.find(item => item.id === commandId);
  const filtered = catalog.filter(item => !query.trim() || `${item.manifest.name} ${item.manifest.id} ${item.manifest.author} ${item.manifest.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((first, second) => first.manifest.name.localeCompare(second.manifest.name, 'zh-CN') || compareExtensionVersions(second.manifest.version, first.manifest.version));
  const reviewUnavailable = !!review && (!selected?.enabled || !!selected.problem || review.preview.fingerprint !== selected.fingerprint || review.project !== project || review.preview.commandId !== commandId);
  const clearReview = () => { setReview(undefined); setError(''); setNote(''); };
  const openPlugin = (info: EditorPluginInfo) => {
    setSelection(pluginKey(info)); setCommandId(info.manifest.commands[0]?.id ?? ''); setDrafts(commandDrafts(info.manifest.commands[0])); clearReview();
  };
  const acceptInfo = (info: EditorPluginInfo) => {
    setCatalog(previous => [...previous.filter(item => pluginKey(item) !== pluginKey(info)), info]);
    openPlugin(info);
  };
  const run = async (label: string, operation: () => Promise<void>, execute = false) => {
    if (pending.current) return;
    generation.current++; setLoading(false); pending.current = true; executing.current = execute; cancelled.current = false;
    setBusy(label); setRunning(execute); setCancelling(false); onBusyChange(true); setError(''); setNote('');
    try { await operation(); } catch (reason) {
      if (alive.current) { if (cancelled.current && execute) setNote('工具执行已取消，未应用本次修改提案。'); else setError(errorMessage(reason)); }
    } finally {
      pending.current = false; executing.current = false;
      if (alive.current) { setBusy(''); setRunning(false); setCancelling(false); onBusyChange(false); setRevision(value => value + 1); }
    }
  };
  const execute = () => {
    if (!selected?.enabled || selected.problem || !command || blockedReason || loading || !studio.runEditorPlugin) return;
    void run('正在运行工具', async () => {
      const snapshot = currentProject.current;
      const values = editorPluginCommandValues(selected.manifest, command.id, commandValues(command, drafts));
      for (const field of command.fields) {
        const value = values[field.id];
        if (value && field.type === 'asset' && !snapshot.assets.some(asset => asset.id === value && (!field.assetKind || asset.kind === field.assetKind))) throw new Error(`「${field.label}」选择的素材已不存在或类别不符，请重新选择。`);
        if (value && field.type === 'character' && !snapshot.characters.some(character => character.id === value)) throw new Error(`「${field.label}」选择的角色已不存在，请重新选择。`);
      }
      setReview(undefined);
      const preview = await studio.runEditorPlugin!(selected.manifest, selected.fingerprint, command.id, values);
      if (!alive.current) return;
      if (cancelled.current) { setNote('工具执行已取消，未应用本次修改提案。'); return; }
      if (currentProject.current !== snapshot) { setNote('运行期间作品已变化，本次结果已失效。请重新运行工具。'); return; }
      setReview({ preview, project: snapshot });
    }, true);
  };
  const cancel = async () => {
    if (!executing.current || cancelling || !studio.cancelEditorPlugin) return;
    cancelled.current = true; setCancelling(true); setError('');
    try { await studio.cancelEditorPlugin(); }
    catch (reason) { if (alive.current) { setError(errorMessage(reason)); setCancelling(false); } }
  };
  const apply = () => {
    if (!review || reviewUnavailable || !review.preview.changed || blockedReason || loading || !studio.applyEditorPluginPreview) return;
    void run('正在应用工具结果', async () => {
      const message = await studio.applyEditorPluginPreview!(review.preview.token);
      if (!alive.current) return;
      setReview(undefined); setNote(message || '已应用，可在主编辑器一次撤销。请保存作品。');
    });
  };
  return <section className="editor-plugin-browser" aria-label="编辑器工具列表">
    <div className="editor-plugin-toolbar">
      <p>工具可读取当前作品、整理文本或提出批量修改。运行后先查看结果，再决定是否应用。</p>
      {blockedReason && <p className="editor-plugin-blocked" role="status">编辑器工具暂不可操作：{blockedReason}</p>}
      <div className="extension-actions">
        <button type="button" className="small-button" disabled={!!busy || !!blockedReason || !studio.addEditorPluginSource} onClick={() => void run('读取编辑器工具', async () => {
          const info = await studio.addEditorPluginSource!();
          if (info && alive.current) { acceptInfo(info); setNote('已加入本机。查看作者与内容后启用，导入不会执行代码。'); }
        })}><FolderOpen size={14} />选择编辑器工具…</button>
        <button type="button" className="small-button" disabled={!!busy || !!blockedReason || !studio.createEditorPlugin} onClick={() => void run('创建工具源码', async () => {
          const directory = await studio.createEditorPlugin!();
          if (directory && alive.current) setNote(`已创建示例源码：${directory}。修改后使用“制作工具版本…”加入本机。`);
        })}><FilePlus2 size={14} />新建工具源码…</button>
        <button type="button" className="small-button" disabled={!!busy || !!blockedReason || !studio.publishEditorPlugin} onClick={() => void run('制作工具版本', async () => {
          const info = await studio.publishEditorPlugin!();
          if (info && alive.current) { acceptInfo(info); setNote(`已制作并加入本机：${info.directory}。启用前请核对内容。`); }
        })}><ArrowDownToLine size={14} />制作工具版本…</button>
        <button type="button" className="small-button" disabled={!!busy || loading} onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} />刷新工具</button>
      </div>
    </div>
    <div className="editor-plugin-content" inert={!!busy} aria-busy={loading}>
      {selection ? <div className="editor-plugin-detail">
        <button type="button" className="extension-back" onClick={() => { setSelection(''); clearReview(); }}><ChevronLeft size={16} />返回编辑器工具列表</button>
        {selected ? <>
          <header><h3 ref={detailHeading} tabIndex={-1}>{selected.manifest.name}<small>v{selected.manifest.version}</small></h3><p>{selected.manifest.description || '作者未填写介绍。'}</p></header>
          <dl className="extension-metadata"><div><dt>作者</dt><dd>{selected.manifest.author}</dd></div><div><dt>使用范围</dt><dd>本机编辑器</dd></div><div><dt>状态</dt><dd>{selected.problem ? '需要检查' : selected.enabled ? '已启用' : '未启用'}</dd></div></dl>
          <section className="editor-plugin-access" aria-label="工具权限与启用">
            <p>代码以当前账户权限运行，可访问文件和网络；独立进程仅隔离崩溃，不是安全沙箱，请只启用可信作者的工具。预览、撤销和取消只处理通过作品接口提交的修改，不能撤回代码对系统的直接操作。</p>
            <p>{selected.manifest.permissions.includes('project.propose') ? '作品接口：读取作品快照，并提出修改建议。' : '作品接口：读取作品快照，返回查询或统计结果。'} 工具保存在本机包库，不随作品导出。</p>
            {selected.problem && <p className="extension-error" role="alert">{selected.problem}</p>}
            <div className="extension-actions"><button type="button" className={selected.enabled || selected.problem ? 'small-button' : 'primary'} disabled={loading || !!blockedReason || !studio.setEditorPluginEnabled} onClick={() => void run(selected.problem ? '清除本机启用记录' : selected.enabled ? '停用工具' : '确认并启用工具', async () => {
              const requested = selected.problem ? false : !selected.enabled;
              const info = await studio.setEditorPluginEnabled!(selected.manifest, selected.fingerprint, requested);
              if (!alive.current) return;
              setCatalog(previous => [...previous.filter(item => pluginKey(item) !== pluginKey(info)), selected.problem ? { ...info, problem: selected.problem } : info]); setReview(undefined);
              setNote(info.enabled === requested ? selected.problem ? '已清除本机启用记录。原文件恢复后仍需重新确认启用。' : requested ? '已启用。选择命令并填写内容后运行。' : '已停用，旧的修改预览已失效。' : '已取消，启用状态保持不变。');
            })}><Power size={14} />{selected.problem ? '清除本机启用记录' : selected.enabled ? '停用工具' : '启用工具…'}</button><span>{selected.problem ? '清除后，原文件恢复也不会自动启用，需要重新确认。' : selected.enabled ? '代码文件发生变化后需要重新核对。' : '启用仅对当前核验版本有效，不会自动执行。'}</span></div>
            <details className="editor-plugin-files"><summary>查看文件与版本指纹</summary><dl><div><dt>插件标识</dt><dd>{selected.manifest.id}</dd></div><div><dt>本机目录</dt><dd>{selected.directory}</dd></div><div><dt>版本指纹</dt><dd><code>{selected.fingerprint}</code></dd></div></dl><ul>{selected.manifest.files.map(file => <li key={file.path}><span>{file.path}</span><code>{file.sha256}</code></li>)}</ul></details>
          </section>
          <form className="editor-plugin-command" aria-label="编辑器工具命令" onSubmit={event => { event.preventDefault(); execute(); }}>
            <label className="editor-plugin-field"><span>工具命令</span><select aria-label="工具命令" value={command?.id ?? ''} onChange={event => {
              const next = selected.manifest.commands.find(item => item.id === event.target.value);
              setCommandId(event.target.value); setDrafts(commandDrafts(next)); clearReview();
            }}>{!command && <option value="">选择命令…</option>}{selected.manifest.commands.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            {command && <>
              {command.description && <p>{command.description}</p>}
              <div className="editor-plugin-fields">{command.fields.map(field => <div key={field.id} className={`editor-plugin-field${field.type === 'boolean' ? ' editor-plugin-checkbox' : ''}`}>
                {field.type !== 'boolean' && <span>{field.label}{field.required && <small>必填</small>}</span>}
                {field.type === 'asset' ? <GamePresetAssetField project={project} label={field.label} kind={field.assetKind} value={String(drafts[field.id] ?? '')} assetUrl={assetUrl} onChange={value => { setDrafts(previous => ({ ...previous, [field.id]: value })); clearReview(); }} />
                  : field.type === 'character' ? <select aria-label={field.label} required={field.required} value={String(drafts[field.id] ?? '')} onChange={event => { setDrafts(previous => ({ ...previous, [field.id]: event.target.value })); clearReview(); }}><option value="">选择角色</option>{drafts[field.id] && !project.characters.some(character => character.id === drafts[field.id]) && <option value={String(drafts[field.id])}>原角色已不存在</option>}{project.characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}</select>
                    : field.type === 'color' ? <div className="game-preset-color"><SharedColorInput label={field.label} triggerLabel={`${field.label}取色器`} value={String(drafts[field.id] ?? '')} allowAlpha={false} inlineHex={false} swatchOnly revision={field.id} onChange={color => { setDrafts(previous => ({ ...previous, [field.id]: color })); clearReview(); }} /><input aria-label={field.label} required={field.required} pattern="#[0-9a-fA-F]{6}" maxLength={7} placeholder="#71C0AB" value={String(drafts[field.id] ?? '')} onChange={event => { setDrafts(previous => ({ ...previous, [field.id]: event.target.value })); clearReview(); }} /></div>
                      : field.type === 'multiline' ? <textarea aria-label={field.label} rows={7} required={field.required} maxLength={1_000_000} value={String(drafts[field.id] ?? '')} onChange={event => { setDrafts(previous => ({ ...previous, [field.id]: event.target.value })); clearReview(); }} />
                  : field.type === 'select' ? <select aria-label={field.label} required={field.required} value={String(drafts[field.id] ?? '')} onChange={event => { setDrafts(previous => ({ ...previous, [field.id]: event.target.value })); clearReview(); }}>{!field.options.some(option => option.value === '') && <option value="">选择…</option>}{field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
                    : field.type === 'boolean' ? <label><input type="checkbox" aria-label={field.label} checked={drafts[field.id] === true} onChange={event => { setDrafts(previous => ({ ...previous, [field.id]: event.target.checked })); clearReview(); }} /><span>{field.label}</span></label>
                      : <input aria-label={field.label} type={field.type === 'number' ? 'number' : 'text'} step={field.type === 'number' ? 'any' : undefined} required={field.required} maxLength={field.type === 'text' ? 32768 : undefined} value={String(drafts[field.id] ?? '')} onChange={event => { setDrafts(previous => ({ ...previous, [field.id]: event.target.value })); clearReview(); }} />}
              </div>)}</div>
            </>}
            <div className="extension-actions"><button type="submit" className="primary" disabled={!selected.enabled || !!selected.problem || !command || loading || !!blockedReason || !studio.runEditorPlugin}><Play size={14} />运行并预览</button><span>通过作品接口提交的修改需要确认，可一次撤销。</span></div>
          </form>
          {review && <section className="editor-plugin-review" aria-label="工具结果预览">
            <h4 ref={reviewHeading} tabIndex={-1}>{review.preview.changed ? '修改预览' : '运行结果'}</h4>
            <p className="editor-plugin-summary">{review.preview.result.summary}</p>
            {!!review.preview.result.messages.length && <ul className="editor-plugin-messages">{review.preview.result.messages.map((message, index) => <li key={index}>{message}</li>)}</ul>}
            {!!review.preview.impacts.length && <ul className="extension-impact-list">{review.preview.impacts.map((impact, index) => <li key={index}>{impact}</li>)}</ul>}
            {!!review.preview.result.changes.length && <ProposalContents key={review.preview.token} review={review} />}
            {reviewUnavailable && <p className="extension-error" role="alert">作品或工具已变化，本次预览已失效。请重新运行。</p>}
            <p className="extension-carried">{review.preview.changed ? '确认后一次应用到当前作品，可在主编辑器撤销。应用不会自动保存。' : '本次没有需要应用的作品修改。'}</p>
            <div className="extension-actions"><button type="button" className="small-button" onClick={() => setReview(undefined)}>关闭预览</button>{review.preview.changed && <button type="button" className="primary" disabled={loading || reviewUnavailable || !!blockedReason || !studio.applyEditorPluginPreview} onClick={apply}><Check size={14} />确认应用</button>}</div>
          </section>}
        </> : <section className="extension-empty"><Wrench size={32} /><h3>{loading ? '正在核对工具…' : '此工具当前不可用'}</h3><p>请刷新本机工具列表。文件缺失或内容变化时，已有结果不能应用。</p></section>}
      </div> : <>
        <label className="extension-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="搜索编辑器工具" placeholder="搜索名称、作者或用途" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <div className="editor-plugin-list-heading"><span>本机工具</span><span>{loading ? '正在检查…' : `${filtered.length} 个版本`}</span></div>
        <div className="extension-card-grid">{filtered.map(info => <button key={pluginKey(info)} type="button" className="extension-card" aria-label={info.manifest.name} data-editor-plugin={info.manifest.id} data-editor-plugin-version={info.manifest.version} onClick={() => openPlugin(info)}>
          <span className="extension-card-top"><span className="extension-card-icon"><Wrench size={24} aria-hidden="true" /></span><span className="extension-card-status">{info.problem ? '需要检查' : info.enabled ? '已启用' : '未启用'}</span></span>
          <span className="extension-card-title"><strong>{info.manifest.name}</strong><span>v{info.manifest.version}</span></span><span className="extension-card-description">{info.manifest.description || '作者未填写介绍。'}</span>
          <span className="extension-card-kinds"><span>编辑器工具</span><span>{info.manifest.commands.length} 个命令</span><span>{info.manifest.permissions.includes('project.propose') ? '可提出修改' : '只读查询'}</span></span>
          <span className="extension-card-footer"><span>{info.manifest.author}</span><span>查看详情<ChevronRight size={14} aria-hidden="true" /></span></span>
        </button>)}</div>
        {!filtered.length && <section className="extension-empty"><Wrench size={32} aria-hidden="true" /><h3>{loading ? '正在读取本机工具…' : query.trim() ? '没有匹配的编辑器工具' : '尚未添加编辑器工具'}</h3><p>{query.trim() ? '试试其他名称或作者。' : '可以选择朋友提供的工具，也可以新建示例源码，制作自己的文本导入或批量整理工具。'}</p></section>}
      </>}
    </div>
    {(busy || error || catalogError || note) && <footer className="extension-feedback editor-plugin-feedback" aria-live="polite">
      <span>{error || catalogError ? <span className="extension-error" role="alert">{error || catalogError}</span> : <span role="status">{busy ? cancelling ? '正在停止工具…' : busy + '…' : note}</span>}</span>
      {running && <button type="button" className="small-button" disabled={cancelling || !studio.cancelEditorPlugin} onClick={() => void cancel()}><Square size={13} />{cancelling ? '正在取消…' : '取消执行'}</button>}
    </footer>}
  </section>;
}
