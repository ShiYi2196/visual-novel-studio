import { useContext, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Boxes, Copy, Plus } from 'lucide-react';
import { gameRuntimeProblems, gameRuntimeVisualPage } from '../core/game-runtime';
import { gameRuntimeDisplayName, gameRuntimeResourceName } from '../core/game-runtime-schema';
import { ensureGameRuntimeUiObject } from '../core/game-runtime-ui';
import type { CustomUiPage, Project } from '../core/model';
import { captureUiSelection, pasteUiSelection } from '../core/ui-component-clipboard';
import { uiPageComponents } from '../core/ui-logic';
import { componentName } from '../core/ui-names';
import { uiPages } from '../core/ui-pages';
import { GameRuntimeLogicEditor } from './GameRuntimeLogicEditor';
import { NumericEditContext, useLiveParameterEdit } from './NumericEditContext';
import { ParameterNavigation } from './ParameterNavigation';
import { UiEditor, type UiFocus } from './UiEditor';
import { ThemeInspector } from './UiInspector';
import { UiPropertyGroup } from './UiPropertyGroup';
import type { GameRuntimeTarget } from './game-runtime-navigation';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import type { OpenBlueprintGraph } from './blueprint-navigation';
import { Field } from './components';

interface Props extends Pick<ComponentProps<typeof UiEditor>, 'navigation' | 'onActiveBlueprint' | 'onActiveAnimation' | 'onActivePage' | 'onPreviewControls' | 'onPreviewAction' | 'onPreviewClosed' | 'onLocateUsage' | 'authoringSessions' | 'saving' | 'textPending'> {
  project: Project;
  commit: Commit;
  assetUrl: AssetUrl;
  target?: GameRuntimeTarget;
  onOpenDefinition?: OpenBlueprintGraph;
  onOpenParameters?: (id: string) => void;
}

export function GameRuntimeEditor(props: Props) {
  const page = gameRuntimeVisualPage(props.project);
  return page ? <GameRuntimeCanvas key={props.project.id + '/' + page.id} {...props} page={page} /> : <GameRuntimeLogicEditor {...props} />;
}

function GameRuntimeCanvas({ project, page, commit, assetUrl, target, onOpenDefinition, onOpenParameters, ...editorProps }: Props & { page: CustomUiPage }) {
  const navigation = useContext(ParameterNavigation), numeric = useContext(NumericEditContext);
  const targetMode = target?.pageView ?? (target?.blueprintFocus ? 'events' : target?.animationFocus ? 'animation' : 'design');
  const [advanced, setAdvanced] = useState(targetMode === 'events'), [notice, setNotice] = useState('');
  const [selectedId, select] = useState(() => target?.uiComponentId ?? project.gameRuntime?.objects.find(item => item.id === target?.objectId)?.uiObjectId);
  const [independentId, openIndependent] = useState<string>();
  const workspace = useRef<HTMLDivElement>(null);
  const edit: Commit = (label, change, options) => {
    try {
      const result = commit(label, draft => {
        if (draft.id !== project.id || draft.gameRuntime?.pageId !== page.id) throw new Error('正在编辑的常驻画布已变化。');
        change(draft);
        const members = gameRuntimeVisualPage(draft)?.components;
        if (!members) throw new Error('常驻画布已不存在。');
        if (members === page.components) return;
        const previousComponents = new Map(page.components.map(component => [component.id, component]));
        const currentComponents = new Map(members.map(component => [component.id, component]));
        for (const object of draft.gameRuntime.objects) {
          if (!object.uiObjectId) continue;
          const before = previousComponents.get(object.uiObjectId);
          const root = currentComponents.get(object.uiObjectId);
          if (before && (!root?.objectRoot || root.parentId)) throw new Error('请先在对象设置中解除常驻逻辑关联，再移动或移除其对象根。');
          if (before && root && before.name !== root.name && root.name?.trim()) object.name = root.name.trim();
        }
      }, options);
      if (result !== false) setNotice('');
      return result;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const localEdit = useLiveParameterEdit(project, numeric ? undefined : edit);
  const activeProject = numeric ? project : localEdit.project, currentCommit = numeric ? edit : localEdit.commit!;
  const targetRoot = target?.uiComponentId ?? project.gameRuntime?.objects.find(object => object.id === target?.objectId)?.uiObjectId;
  const independentTarget = useMemo<GameRuntimeTarget>(() => ({ objectId: independentId, componentId: target?.objectId === independentId ? target?.componentId : undefined }), [independentId, target?.objectId, target?.componentId]);
  const focus = useMemo<UiFocus | undefined>(() => target ? { request: target.blueprintFocus?.request ?? 1, target: { page: 'custom', customPageId: page.id, componentId: targetRoot }, pageView: targetMode } : undefined, [target, page.id, targetRoot, targetMode]);
  useEffect(() => {
    if (!target) return;
    setAdvanced(targetMode === 'events'); select(targetRoot);
    openIndependent(target.objectId && !targetRoot ? target.objectId : undefined);
  }, [target, targetRoot, targetMode]);
  useEffect(() => {
    if (!target?.componentId || selectedId !== targetRoot || advanced) return;
    const frame = requestAnimationFrame(() => {
      const field = workspace.current?.querySelector<HTMLElement>(`[data-runtime-component="${CSS.escape(target.componentId!)}"]`);
      const details = field?.closest('details');
      if (details && !details.open) details.querySelector('summary')?.click();
      field?.scrollIntoView({ block: 'nearest' }); field?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [target, selectedId, targetRoot, advanced]);

  const name = gameRuntimeDisplayName(project.gameRuntime);
  const unlinked = project.gameRuntime!.objects.filter(object => !object.uiObjectId);
  const settings = <section className="game-runtime-page-settings compact-parameters" aria-label="常驻画布设置">
    <h3>{page.name}</h3>
    <UiPropertyGroup title="常驻生命周期" id="persistent-lifetime" icon={<Boxes size={15} />} defaultOpen>
      <dl><dt>游戏启动</dt><dd>创建常驻实例。切换界面时保持运行。</dd><dt>隐藏对象</dt><dd>隐藏画面和点击区域，保留私有状态与定时器。</dd><dt>停用常驻对象</dt><dd>关闭该对象的常驻组件、画面与输入。</dd><dt>恢复初始设置</dt><dd>按各参数的「随设置重置」选项恢复初始值。</dd><dt>游戏退出</dt><dd>执行退出事件后结束实例。</dd></dl>
    </UiPropertyGroup>
    <UiPropertyGroup title="从已有页面复用" id="persistent-import"><CopyPageObject project={project} pageId={page.id} commit={edit} onSelect={id => { select(id); setAdvanced(false); }} /></UiPropertyGroup>
    {unlinked.length > 0 && <UiPropertyGroup title="独立逻辑对象" summary={String(unlinked.length)} defaultOpen>{unlinked.map(object => <div className="game-runtime-actions" key={object.id}><button type="button" className="text-button" onClick={() => openIndependent(object.id)}>{object.name}</button><button type="button" className="icon-button" title={`为${object.name}添加画布根`} aria-label={`为${object.name}添加画布根`} onClick={() => {
      let rootId: string | undefined;
      if (edit('为常驻对象创建画布根', draft => { rootId = ensureGameRuntimeUiObject(draft, object.id).id; }, { separate: true }) !== false && rootId) { select(rootId); setAdvanced(false); }
    }}><Plus size={13} /></button></div>)}</UiPropertyGroup>}
    {gameRuntimeProblems(project).filter(problem => !problem.componentId).map(problem => <p className="game-runtime-problem" key={problem.message} role="status">{problem.message}</p>)}
  </section>;
  if (independentId && unlinked.some(object => object.id === independentId)) return <GameRuntimeLogicEditor project={activeProject} commit={currentCommit} target={independentTarget} onOpenDefinition={onOpenDefinition} onOpenParameters={onOpenParameters ?? navigation} onReturnToCanvas={() => openIndependent(undefined)} />;
  return <div ref={workspace} className="game-runtime-workspace game-runtime-visual" data-game-runtime-editor data-runtime-page={page.id} aria-label={gameRuntimeResourceName}>
    {notice && <p className="game-runtime-problem" role="alert">{notice}</p>}
    <UiEditor {...editorProps} project={activeProject} commit={currentCommit} numericEdit={numeric ?? localEdit.controls!} persistentCanvas={{ pageId: page.id, name, settings }}
      select={select} selectedId={selectedId} focus={focus} assetUrl={assetUrl} openBlueprint={onOpenDefinition} blueprintFocus={target?.blueprintFocus} animationFocus={target?.animationFocus} advanced={advanced} onAdvancedChange={setAdvanced}
      inspector={pageContext => <aside className="inspector ui-inspector-shell"><div className="inspector-scroll"><ThemeInspector project={activeProject} id={selectedId} selectUi={select} assetUrl={assetUrl} commit={currentCommit}
        pageContext={pageContext} onParameter={onOpenParameters ?? navigation} /></div></aside>} />
  </div>;
}

function CopyPageObject({ project, pageId, commit, onSelect }: { project: Project; pageId: string; commit: Commit; onSelect: (id: string) => void }) {
  const pages = useMemo(() => uiPages(project).filter(page => page.id !== pageId && !page.disabled && uiPageComponents(project, page.id).some(component => component.objectRoot && !component.parentId)), [project.ui, pageId]);
  const [chosenPage, choosePage] = useState(''), [chosenRoot, chooseRoot] = useState('');
  const source = pages.find(item => item.id === chosenPage) ?? pages[0];
  const roots = source ? uiPageComponents(project, source.id).filter(component => component.objectRoot && !component.parentId) : [];
  const root = roots.find(item => item.id === chosenRoot) ?? roots[0];
  return <div className="game-runtime-reuse">
    <Field label="页面"><select aria-label="复用来源页面" value={source?.id ?? ''} disabled={!source} onChange={event => { choosePage(event.currentTarget.value); chooseRoot(''); }}>
      {!source && <option value="">没有可复用的页面对象</option>}{pages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}
    </select></Field>
    {source && <Field label="对象"><select aria-label="复用来源对象" value={root?.id ?? ''} onChange={event => chooseRoot(event.currentTarget.value)}>{roots.map(item => <option key={item.id} value={item.id}>{componentName(item)}</option>)}</select></Field>}
    <button type="button" className="text-button" disabled={!source || !root} onClick={() => {
      if (!source || !root) return;
      let id: string | undefined;
      if (commit('从已有页面复制常驻对象', draft => { [id] = pasteUiSelection(draft, captureUiSelection(draft, source.id, [root.id]), pageId); }, { separate: true }) !== false && id) onSelect(id);
    }}><Copy size={13} />复制到常驻画布</button>
  </div>;
}
