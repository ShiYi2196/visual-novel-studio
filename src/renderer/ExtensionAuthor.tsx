import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, ChevronLeft, X } from 'lucide-react';
import type { Project } from '../core/model';
import type { StudioBridge } from '../core/bridge';
import { draftExtension, extensionIdFromProject, normalizeExtensionSelection, shareableAnimationPresets, shareableBlueprints, shareableComponents, shareableFlowStyles, shareablePages, shareablePrefabs, type ExtensionSelection } from '../core/extension-authoring';
import { logicSummary } from '../core/extension-pages';
import { bindingAccessNames } from '../core/extension-bindings';
import { extensionThemeNames, extensionThemeSlots, matchesThemeAsset, readThemeSetting, validThemeNumber } from '../core/extension-theme';
import { parameterKindNames } from '../core/parameter-sets';
import { gameDataEntry } from '../core/game-data';
import { errorMessage } from '../core/error-message';
import { ExtensionPageContract } from './ExtensionPageContract';
import { ExtensionThemeDetails, themeScope, themeValueSummary } from './ExtensionThemeDetails';
import { ExtensionFlowStyleDetails, flowStyleScope } from './ExtensionFlowStyleDetails';
import { ExtensionSources } from './ExtensionSources';

export function ExtensionAuthor({ project, studio, onClose, blockedReason = '' }: { project: Project; studio: StudioBridge; onClose: () => void; blockedReason?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pages = useMemo(() => shareablePages(project), [project]), blueprints = useMemo(() => shareableBlueprints(project), [project]);
  const components = useMemo(() => shareableComponents(project), [project]);
  const flowStyles = useMemo(() => shareableFlowStyles(project), [project]);
  const animationPresets = useMemo(() => shareableAnimationPresets(project), [project]);
  const prefabs = useMemo(() => shareablePrefabs(project), [project]);
  const [selection, setSelection] = useState<ExtensionSelection>({ pages: [], blueprints: [] });
  const [name, setName] = useState('');
  const [id, setId] = useState(extensionIdFromProject(project.id));
  const [version, setVersion] = useState('1.0.0');
  const [author, setAuthor] = useState('');
  const [license, setLicense] = useState('');
  const [description, setDescription] = useState('');
  const [review, setReview] = useState(false);
  const [reviewProject, setReviewProject] = useState<Project>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [configurationLoading, setConfigurationLoading] = useState(!!studio.extensionDevelopmentSettings);
  const [configurationNotice, setConfigurationNotice] = useState('');
  useEffect(() => {
    let active = true;
    if (!studio.extensionDevelopmentSettings) return;
    void studio.extensionDevelopmentSettings(project).then(configuration => {
      if (!active || !configuration) return;
      setSelection(normalizeExtensionSelection(project, configuration.selection));
      setId(configuration.metadata.id); setName(configuration.metadata.name); setVersion(configuration.metadata.version);
      setAuthor(configuration.metadata.author); setLicense(configuration.metadata.license); setDescription(configuration.metadata.description ?? '');
      setConfigurationNotice('已读取此工程保存的制作配置。');
    }).catch(reason => { if (active) setConfigurationNotice('未能读取制作配置：' + errorMessage(reason)); })
      .finally(() => { if (active) setConfigurationLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const metadata = { id, name, version, author, license, description };
  const draft = useMemo(() => review ? draftExtension(project, selection, metadata) : undefined, [review, project, selection, id, name, version, author, license, description]);
  const carried = draft?.contents?.resources ?? [];
  const count = (kind: (typeof carried)[number]['kind'] | 'component') => carried.filter(resource => kind === 'component'
    ? resource.kind === 'blueprint' && !!resource.graph.componentDefinition : kind === 'blueprint'
      ? resource.kind === 'blueprint' && !resource.graph.componentDefinition : resource.kind === kind).length;
  const held = ([['editorPage', '个编辑页'], ['page', '个页面'], ['dataTable', '张数据表'], ['gamePreset', '个玩法预设'], ['gamePage', '个自定义游戏页'], ['component', '个组件'], ['blueprint', '张蓝图'], ['clickPlan', '个点击步骤组合'], ['prefab', '个控件预制体'], ['theme', '项基础主题设置'], ['flowStyle', '个节点外观预设'], ['animationPreset', '个界面动画预设'], ['asset', '项素材']] as const).filter(([kind]) => count(kind)).map(([kind, unit]) => `${count(kind)} ${unit}`);
  const holding = held.length > 1 ? `${held.slice(0, -1).join('、')}和 ${held.at(-1)}` : held[0];
  const gameValues = [...new Set(draft?.contents?.gameData.map(item => gameDataEntry(item.source).name))];
  const selectedThemes = selection.themes ?? [], selectedFlowStyles = selection.flowStyles ?? [], selectedPrefabs = selection.prefabs ?? [];
  const selectedComponents = selection.components ?? [], selectedPresets = selection.gamePresets ?? [];
  const selectedAnimationPresets = selection.animationPresets ?? [];
  const selectedClickPlans = selection.clickPlans ?? [];
  const selectedTables = selection.dataTables ?? [];
  const selectedEditorPages = selection.editorPages ?? [];
  const offered = selection.pages.length + selection.blueprints.length + selectedComponents.length + selectedThemes.length + selectedFlowStyles.length + selectedPrefabs.length + selectedPresets.length + selectedAnimationPresets.length + selectedClickPlans.length + selectedEditorPages.length;
  const edit = <T,>(set: (value: T) => void) => (value: T) => { set(value); setReview(false); setError(''); };
  const toggle = (kind: 'pages' | 'blueprints' | 'components' | 'animationPresets', value: string, checked: boolean) => edit(setSelection)({ ...selection, [kind]: checked ? [...(selection[kind] ?? []), value] : (selection[kind] ?? []).filter(item => item !== value) } as ExtensionSelection);

  const close = () => { if (!busy) onClose(); };
  const save = async () => {
    if (busy || !draft?.manifest || !studio.exportExtension || blockedReason || project !== reviewProject) return;
    setBusy(true); setError('');
    try {
      const directory = await studio.exportExtension(project, selection, metadata);
      if (directory) setSaved(directory);
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };
  const saveConfiguration = async () => {
    if (busy || !draft?.manifest || !studio.saveExtensionDevelopmentSettings || blockedReason || project !== reviewProject) return;
    setBusy(true); setError('');
    try {
      const result = await studio.saveExtensionDevelopmentSettings(project, selection, metadata);
      setConfigurationNotice('制作配置已保存：' + result.file + '。接收作品可从扩展详情挂载这个开发工程。');
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };
  return createPortal(<dialog ref={dialog} className="dialog extension-author" aria-label="制作扩展" aria-modal="true"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); if (!event.repeat) close(); } }}>
    <header className="extension-author-header"><button type="button" className="extension-back" disabled={busy} onClick={close}><ChevronLeft size={14} />返回扩展</button><h2>制作扩展</h2><button type="button" className="icon-button" aria-label="关闭制作扩展" title="关闭制作扩展" disabled={busy} onClick={close}><X size={18} /></button></header>
    {configurationLoading ? <p role="status">正在读取制作配置…</p> : saved ? <section className="extension-author-result" role="status"><h3>扩展已保存</h3><p>{saved}</p><p>把整个文件夹发给对方。对方在「扩展 → 选择本地扩展…」里选择其中的 extension.vns.json。</p><button type="button" className="primary" onClick={close}>完成</button></section> : <form className="extension-author-form" onSubmit={event => { event.preventDefault(); setReviewProject(project); setReview(true); }}>
      {configurationNotice && <p className="extension-author-count" role="status">{configurationNotice}</p>}
      {!!project.editorPages?.length && <fieldset disabled={busy || review}><legend>编辑器页面</legend>
        <div className="extension-author-items extension-author-items-detailed" role="group" aria-label="要分享的编辑页">{project.editorPages.map(page => <label key={page.id}><input type="checkbox" checked={selectedEditorPages.includes(page.id)} onChange={event => edit(setSelection)({ ...selection, editorPages: event.target.checked ? [...selectedEditorPages, page.id] : selectedEditorPages.filter(id => id !== page.id) })} /><span>{page.name}<small>{page.presetIds.length} 个起步模板</small></span></label>)}</div>
        <p className="extension-author-count">安装后可从编辑器顶部的加号添加此页面；模板、游戏页面、事件与素材会一起带上。</p>
      </fieldset>}
      <fieldset disabled={busy || review}>
        <legend>要分享的页面</legend>
        {pages.length ? <div className="extension-author-items" role="group" aria-label="要分享的页面">{pages.map(page => <label key={page.slot}><input type="checkbox" checked={selection.pages.includes(page.slot)} onChange={event => toggle('pages', page.slot, event.target.checked)} />{page.name}<small>{[page.native ? '系统默认内容' : `${page.controls} 个控件`, page.stageViewport && '演出区域', page.pageInterface && '页面接口'].filter(Boolean).join(' · ')}</small></label>)}</div>
          : <p className="extension-author-count">当前界面方案还没有可分享的页面。可分享自制页面、有输入或返回结果的原生页面，以及自定了演出区域的原生对话页。</p>}
      </fieldset>
      {!!components.length && <fieldset disabled={busy || review}>
        <legend>要分享的组件</legend>
        <div className="extension-author-items" role="group" aria-label="要分享的组件">{components.map(component => <label key={component.id}><input type="checkbox" checked={selectedComponents.includes(component.id)} onChange={event => toggle('components', component.id, event.target.checked)} />{component.name}<small>{component.actionModule && '按钮动作模块 · '}{component.implementation === 'script' ? '脚本实现' : '蓝图实现'}</small></label>)}</div>
        <p className="extension-author-count">组件定义作为独立资源分享，挂载页面或其他蓝图用到的定义会自动随依赖带上；安装不会自动挂载到界面。</p>
      </fieldset>}
      {!!blueprints.length && <fieldset disabled={busy || review}>
        <legend>要分享的蓝图</legend>
        <div className="extension-author-items" role="group" aria-label="要分享的蓝图">{blueprints.map(graph => <label key={graph.id}><input type="checkbox" checked={selection.blueprints.includes(graph.id)} onChange={event => toggle('blueprints', graph.id, event.target.checked)} />{graph.name}</label>)}</div>
      </fieldset>}
      {!!project.dataTables?.length && <fieldset disabled={busy || review}><legend>数据表</legend>
        <div className="extension-author-items" role="group" aria-label="要分享的数据表">{project.dataTables.map(table => <label key={table.id}>
          <input type="checkbox" checked={selectedTables.includes(table.id)} onChange={event => edit(setSelection)({ ...selection,
            dataTables: event.target.checked ? [...selectedTables, table.id] : selectedTables.filter(id => id !== table.id) })} />{table.name}
        </label>)}</div>
      </fieldset>}
      {!!project.gamePresets?.length && <fieldset disabled={busy || review}><legend>玩法预设</legend>
        <div className="extension-author-items extension-author-items-detailed" role="group" aria-label="要分享的玩法预设">{project.gamePresets.map(preset => <label key={preset.id}><input type="checkbox" checked={selectedPresets.includes(preset.id)} onChange={event => edit(setSelection)({ ...selection, gamePresets: event.target.checked ? [...selectedPresets, preset.id] : selectedPresets.filter(id => id !== preset.id) })} /><span>{preset.name}<small>{project.ui.customPages.find(page => page.id === preset.pageId)?.name ?? '游戏页面缺失'}</small></span></label>)}</div>
      </fieldset>}
      {!!prefabs.length && <fieldset disabled={busy || review}>
        <legend>控件预制体</legend>
        <div className="extension-author-items" role="group" aria-label="要分享的控件预制体">{prefabs.map(prefab => <label key={prefab.id}><input type="checkbox" data-extension-prefab-choice={prefab.id} checked={selectedPrefabs.includes(prefab.id)} onChange={event => edit(setSelection)({ ...selection, prefabs: event.target.checked ? [...selectedPrefabs, prefab.id] : selectedPrefabs.filter(id => id !== prefab.id) })} />{prefab.name}</label>)}</div>
        <p className="extension-author-count">分享可重复放置的控件组合，内部事件、动画和实际使用的素材一起带上；实例的变量由接收作品绑定。</p>
      </fieldset>}
      <p className="extension-author-count">页面的演出区域、事件蓝图、页面变量和界面动画随整页一起带上；采用时也会替换这一页的控件和系统默认内容设置。用到的图片、字体、声音和被调用的蓝图会自动带上。</p>
      <fieldset disabled={busy || review}>
        <legend>基础主题</legend>
        <div className="extension-author-items extension-theme-choices" role="group" aria-label="要分享的基础主题">{extensionThemeSlots.map(slot => {
          const setting = readThemeSetting(project.ui, slot), asset = project.assets.find(item => item.id === setting.assetId);
          const numeric = slot === 'dialogueHeight' || slot === 'dialogueOpacity';
          return <label key={slot}><input type="checkbox" aria-label={extensionThemeNames[slot]} data-extension-theme-choice={slot} checked={selectedThemes.includes(slot)} disabled={numeric ? setting.value === undefined || !validThemeNumber(slot, setting.value) : !asset || !matchesThemeAsset(slot, asset)}
            onChange={event => edit(setSelection)({ ...selection, themes: event.target.checked ? [...selectedThemes, slot] : selectedThemes.filter(item => item !== slot) })} /><span>{extensionThemeNames[slot]}<small>{themeValueSummary(project, slot, setting)}</small></span></label>;
        })}</div>
        {project.ui.activeInstanceId && <p className="extension-author-count">分享的是基础主题，当前方案单独指定的素材和数值不会带走。</p>}
      </fieldset>
      {!!flowStyles.length && <fieldset disabled={busy || review}>
        <legend>节点外观预设</legend>
        <div className="extension-author-items" role="group" aria-label="要分享的节点外观预设">{flowStyles.map(preset => <label key={preset.id}><input type="checkbox" data-extension-flow-style-choice={preset.id} checked={selectedFlowStyles.includes(preset.id)} onChange={event => edit(setSelection)({ ...selection, flowStyles: event.target.checked ? [...selectedFlowStyles, preset.id] : selectedFlowStyles.filter(id => id !== preset.id) })} />{preset.name}</label>)}</div>
        <p className="extension-author-count">只分享预设和它用到的素材，不带走原作剧情或节点分配。接收后可自己选择使用位置。</p>
      </fieldset>}
      {!!animationPresets.length && <fieldset disabled={busy || review}>
        <legend>界面动画预设</legend>
        <div className="extension-author-items" role="group" aria-label="要分享的界面动画预设">{animationPresets.map(preset => <label key={preset.id}><input type="checkbox" checked={selectedAnimationPresets.includes(preset.id)} onChange={event => toggle('animationPresets', preset.id, event.target.checked)} />{preset.name}</label>)}</div>
      </fieldset>}
      {!!selectedClickPlans.length && <p className="extension-author-count">沿用旧制作配置中的 {selectedClickPlans.length} 个步骤组合。</p>}
      <label>扩展名称<input required maxLength={120} value={name} onChange={event => edit(setName)(event.target.value)} /></label>
      <label>作者<input required maxLength={120} value={author} onChange={event => edit(setAuthor)(event.target.value)} /></label>
      <label>许可<input required maxLength={2000} value={license} onChange={event => edit(setLicense)(event.target.value)} placeholder="例如：CC BY 4.0，或写明可以怎样使用" /></label>
      <label>简介<textarea maxLength={2000} rows={2} value={description} onChange={event => edit(setDescription)(event.target.value)} /></label>
      <details className="extension-author-advanced"><summary>高级设置</summary><label>扩展编号<input required maxLength={80} value={id} onChange={event => edit(setId)(event.target.value)} /></label><label>版本号<input required pattern="(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}" value={version} onChange={event => edit(setVersion)(event.target.value)} /></label><p className="extension-author-count">更新同一个扩展时保持编号不变、提高版本号。</p></details>
      {!review ? <div className="extension-author-actions"><button type="submit" className="primary" disabled={!offered}>检查内容</button></div> : <section className="extension-author-review" aria-label="导出预览">
        <h3>导出预览</h3><p>{name} · v{version}</p>
        {draft?.manifest && <>
          <p>包含 {holding}。不含剧情、角色和作品里的其他内容。</p>
          {carried.map(resource => resource.kind === 'editorPage' && <p key={resource.id}>编辑页「{resource.name}」可添加到顶部工作区，使用 {resource.content.presetIds.length} 个起步模板。</p>)}
          {carried.map(resource => resource.kind === 'blueprint' && resource.graph.componentDefinition && <p key={resource.id}>{resource.graph.actionModule ? '按钮动作模块' : '组件'}“{resource.name}”由{resource.graph.script ? '脚本' : '蓝图'}实现，{resource.graph.actionModule ? '可从按钮的「添加操作」选择。' : '安装后可在界面对象的组件列表中挂载。'}</p>)}
          {carried.map(resource => resource.kind === 'page' && resource.content.logic && <p key={resource.id}>{resource.name}带有 {logicSummary(resource.content.logic)}。</p>)}
          {carried.map(resource => resource.kind === 'page' && <ExtensionPageContract key={resource.id} project={project} {...resource} />)}
          {carried.map(resource => resource.kind === 'prefab' && <p key={resource.id}>{resource.name}：{resource.content.components.length} 个控件、{resource.content.exposed.length} 个公开字段、{resource.content.bindings.length} 个变量接口。</p>)}
          {carried.map(resource => resource.kind === 'theme' && <ExtensionThemeDetails key={resource.id} project={project} slot={resource.slot} setting={resource.content} />)}
          {!!count('theme') && <p className="extension-author-count">{themeScope(selectedThemes)}</p>}
          {carried.map(resource => resource.kind === 'flowStyle' && <ExtensionFlowStyleDetails key={resource.id} project={project} preset={resource.content} />)}
          {carried.map(resource => resource.kind === 'animationPreset' && <p key={resource.id}>界面动画预设 · {resource.name} · {resource.content.duration} 秒 · {resource.content.tracks.length} 条轨道</p>)}
          {carried.map(resource => resource.kind === 'clickPlan' && <p key={resource.id}>{resource.content.reusable ? '点击步骤预设' : '按钮专用步骤'} · {resource.name} · {resource.content.steps.length} 步</p>)}
          {!!count('flowStyle') && <p className="extension-author-count">{flowStyleScope}</p>}
          {!!draft.manifest.bindings.length && <p>使用扩展的作品需要提供这些参数：{draft.manifest.bindings.map(binding => `${binding.name}（${parameterKindNames[binding.type]}，${bindingAccessNames[binding.access]}）`).join('、')}。</p>}
          {!!gameValues.length && <p>读取游戏数据：{gameValues.join('、')}。对方的作品会自动对应，不需要另外提供。</p>}
          <p>作者：{author} · 许可：{license}</p>
          <p className="extension-author-count">本次填写的作者和许可描述本次整理；原内容的作者和原许可仍会保留。</p>
          <ExtensionSources resources={carried} />
          <p className="extension-author-count">请确认自己有权分发其中的每一项素材。</p>
        </>}
        {!!draft?.problems.length && <div className="extension-problems" role="alert"><strong>暂不能制作</strong><ul>{draft.problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul></div>}
        {!studio.exportExtension && <p className="extension-error" role="alert">此环境不能写出扩展文件夹，请使用桌面编辑器。</p>}
        {blockedReason && <p className="extension-error" role="alert">{blockedReason}</p>}
        {project !== reviewProject && <p className="extension-error" role="alert">作品已变化，请返回修改并重新检查内容。</p>}
        {error && <p className="extension-error" role="alert">{error}</p>}
        <div className="extension-actions"><button type="button" className="small-button" disabled={busy} onClick={() => { setReview(false); setError(''); }}><ChevronLeft size={14} />返回修改</button>{studio.saveExtensionDevelopmentSettings && <button type="button" className="small-button" disabled={busy || !draft?.manifest || !!blockedReason || project !== reviewProject} onClick={() => void saveConfiguration()}>保存制作配置</button>}<button type="button" className="primary" disabled={busy || !draft?.manifest || !studio.exportExtension || !!blockedReason || project !== reviewProject} onClick={() => void save()}><ArrowDownToLine size={15} />{busy ? '正在保存…' : '选择文件夹并保存'}</button></div>
      </section>}
    </form>}
  </dialog>, document.body);
}
