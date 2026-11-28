import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ClipboardPaste, Copy } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import type { UiController } from '../core/ui-controller-schema';
import { captureUiControllerLogic, mergeUiControllerLogic, parseUiControllerLogic, serializeUiControllerLogic, uiControllerLogicDependencyKey, uiControllerLogicCandidates, type UiControllerLogic, type UiControllerLogicDependency } from '../core/ui-controller-sharing';
import { Field } from './components';

type Props = { project: Project; page: UiComponent['page']; pageId: string; controller?: UiController; disabled: boolean;
  onApply(logic: UiControllerLogic, mapping: ReadonlyMap<string, string>): boolean | string };
type DialogMode = { kind: 'copy'; text: string } | { kind: 'paste' };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const typeNames = { number: '数值', boolean: '开关', string: '文字', image: '图片素材', video: '视频素材', asset: '素材' } as const;

function dependencyLabel(dependency: UiControllerLogicDependency) {
  const description = dependency.kind === 'variable' ? `${typeNames[dependency.type]} · ${dependency.scope === 'player' ? '本机变量' : '作品变量'}${dependency.dataSource ? ' · 游戏数据' : ''}`
    : dependency.kind === 'blueprint' ? '可由按钮调用的蓝图' : dependency.kind === 'character' ? '角色音量目标'
      : `${typeNames[dependency.type]} · ${dependency.kind === 'pageInput' ? '本页输入' : '本页返回值'}`;
  return `${dependency.name}（${description}）`;
}

export function UiPageControllerShareActions({ project, page, pageId, controller, disabled, onApply, mode: externalMode, onCloseExternal }: Props & { mode?: 'copy' | 'paste'; onCloseExternal?: () => void }) {
  const [mode, setMode] = useState<DialogMode>(), [notice, setNotice] = useState('');
  const copy = () => {
    if (!controller) return;
    try {
      const text = serializeUiControllerLogic(captureUiControllerLogic(project, page, controller, pageId));
      setNotice(''); setMode({ kind: 'copy', text });
    } catch (error) { setNotice(errorText(error)); }
  };
  if (externalMode) {
    const computed: DialogMode | undefined = externalMode === 'paste' ? { kind: 'paste' } : (() => {
      if (!controller) return undefined;
      try { return { kind: 'copy', text: serializeUiControllerLogic(captureUiControllerLogic(project, page, controller, pageId)) }; }
      catch (error) { setNotice(errorText(error)); return undefined; }
    })();
    return <>
      {notice && <p className="ui-inspector-notice" role="alert">{notice}</p>}
      {computed && <ControllerLogicDialog mode={computed} project={project} page={page} pageId={pageId} controller={controller} disabled={disabled} onApply={onApply} close={() => onCloseExternal?.()} />}
    </>;
  }
  return <><div className="ui-page-controller-row-actions">
    {controller && <button type="button" className="text-button" disabled={disabled || !controller.routes.length && !controller.openSlots?.length} onClick={copy}><Copy size={13} aria-hidden="true" />只分享逻辑</button>}
    <button type="button" className="text-button" disabled={disabled} onClick={() => { setNotice(''); setMode({ kind: 'paste' }); }}><ClipboardPaste size={13} aria-hidden="true" />粘贴控制器逻辑</button>
  </div>{notice && <p className="ui-inspector-notice" role="alert">{notice}</p>}
  {mode && <ControllerLogicDialog mode={mode} project={project} page={page} pageId={pageId} controller={controller} disabled={disabled} onApply={onApply} close={() => setMode(undefined)} />}</>;
}

function ControllerLogicDialog({ mode, project, page, pageId, controller, disabled, onApply, close }: Props & { mode: DialogMode; close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null), textInput = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(''), [notice, setNotice] = useState(''), [logic, setLogic] = useState<UiControllerLogic>();
  const [mapping, setMapping] = useState<ReadonlyMap<string, string>>(() => new Map());
  const title = mode.kind === 'copy' ? '分享页面控制器逻辑' : '粘贴页面控制器逻辑';
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    if (mode.kind === 'copy') textInput.current?.select();
    return () => element?.close();
  }, [mode]);
  const dependencies = useMemo(() => logic?.dependencies.map(dependency => ({ dependency, key: uiControllerLogicDependencyKey(dependency), candidates: uiControllerLogicCandidates(project, page, logic, dependency, pageId) })) ?? [], [logic, project, page, pageId]);
  const ready = !!logic && dependencies.every(({ key, candidates }) => candidates.some(candidate => candidate.id === mapping.get(key)));
  const review = () => {
    try {
      const parsed = parseUiControllerLogic(text);
      if (parsed.page !== page) throw new Error('这段逻辑属于另一类页面，未导入任何槽位。');
      setLogic(parsed); setMapping(new Map()); setNotice('');
    } catch (error) { setNotice(errorText(error)); }
  };
  const apply = () => {
    if (!logic || disabled) return;
    try {
      mergeUiControllerLogic(project, page, controller, logic, mapping, pageId);
      const result = onApply(logic, mapping);
      if (result === true) close();
      else setNotice(typeof result === 'string' ? result : '未导入槽位，请检查当前页面或编辑状态。');
    } catch (error) { setNotice(errorText(error)); }
  };
  return createPortal(<dialog ref={dialog} className="dialog ui-controller-share-dialog" aria-label={title} onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => event.stopPropagation()}>
    <h2>{title}</h2>
    {mode.kind === 'copy' ? <>
      <p>可把整段文本发送给别人。只包含槽位和依赖声明；不含目标组件、变量值、蓝图实现或布局。</p>
      <textarea ref={textInput} aria-label="控制器分享文本" rows={8} readOnly value={mode.text} onFocus={event => event.currentTarget.select()} />
      <div className="ui-page-controller-row-actions"><button type="button" className="small-button" onClick={async () => {
        try { await navigator.clipboard.writeText(mode.text); setNotice('已复制，可粘贴到消息中。'); }
        catch { textInput.current?.focus(); textInput.current?.select(); setNotice('无法访问系统剪贴板。文本已选中，请手动复制。'); }
      }}>复制文本</button><button type="button" className="text-button" onClick={close}>关闭</button></div>
    </> : logic ? <>
      <p>将添加 {logic.slots.length} 个未连接槽位。不覆盖现有槽位，不导入资源，也不会自动连接目标组件。</p>
      {dependencies.map(({ dependency, key, candidates }) => {
        const label = dependencyLabel(dependency);
        return <Field key={key} label={label} layout="stacked"><select aria-label={`映射${label}`} value={mapping.get(key) ?? ''} onChange={event => {
          const id = event.currentTarget.value;
          setMapping(previous => { const next = new Map(previous); if (id) next.set(key, id); else next.delete(key); return next; });
          setNotice('');
        }}><option value="">{candidates.length ? '选择本地依赖…' : '没有兼容的本地依赖'}</option>
          {candidates.map(({ id, name }) => <option key={id} value={id}>{name} · {id}</option>)}
        </select></Field>;
      })}
      <div className="ui-page-controller-row-actions"><button type="button" className="primary" disabled={disabled || !ready} onClick={apply}>导入为未连接槽位</button>
        <button type="button" className="text-button" onClick={() => { setLogic(undefined); setNotice(''); }}>返回文本</button><button type="button" className="text-button" onClick={close}>取消</button></div>
    </> : <>
      <p>请粘贴从消息中复制的完整文本。</p>
      <textarea ref={textInput} autoFocus aria-label="控制器分享文本" rows={8} value={text} onChange={event => { setText(event.currentTarget.value); setNotice(''); }} />
      <div className="ui-page-controller-row-actions"><button type="button" className="primary" disabled={disabled || !text.trim()} onClick={review}>核对依赖</button><button type="button" className="text-button" onClick={close}>取消</button></div>
    </>}
    {notice && <p role="status">{notice}</p>}
  </dialog>, document.body);
}
