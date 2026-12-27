import { lazy, Suspense, useEffect, useState } from 'react';
import { CopyPlus, Plus, RotateCcw, ScanEye, Trash2 } from 'lucide-react';
import { makeInvestigationPoint, maxInvestigationPoints, type InvestigationPoint, type InvestigationSceneDraft } from '../core/investigation-scene';
import type { Project } from '../core/model';
import { UiAssetSelect } from './AssetPicker';
import { IconButton } from './components';
import { useGamePresetAssetUrl } from './GamePresetAssetField';
import { InvestigationSceneCanvas } from './InvestigationSceneCanvas';
import { NumberInput } from './NumberInput';
import { EditorPageTextInput } from './EditorPageTextInput';
import { SceneParameters } from './SceneParameters';
import { ScenePointOperations } from './ScenePointOperations';
import { duplicateScenePoint } from '../core/scene-point-operations';
import type { Commit } from './editor';
import './investigation-scene.css';

const ScenePreview = lazy(() => import('./UiLogicPreview').then(module => ({ default: module.UiLogicPreview })));

export function InvestigationSceneEditor({ project, value, onChange, deferNames = false, presetId, commit, onOpenEvents, onOpenDefinition }: {
  project: Project; value: InvestigationSceneDraft; onChange: (value: InvestigationSceneDraft) => void; deferNames?: boolean;
  presetId?: string; commit?: Commit; onOpenEvents?: () => void; onOpenDefinition?: (id: string) => void;
}) {
  const [selected, setSelected] = useState(value.points[0]?.id), [testing, setTesting] = useState(false);
  const [previewGeneration, setPreviewGeneration] = useState(0);
  const [operationError, setOperationError] = useState('');
  const [response, setResponse] = useState<InvestigationPoint>(), [pending, setPending] = useState<InvestigationPoint>(), [finished, setFinished] = useState<'completed' | 'cancelled'>();
  const assetUrl = useGamePresetAssetUrl(project);
  const point = value.points.find(item => item.id === selected) ?? value.points[0];
  const preset = project.gamePresets?.find(item => item.id === presetId);
  const page = project.ui.customPages.find(item => item.id === preset?.pageId);
  const reset = () => { setResponse(undefined); setPending(undefined); setFinished(undefined); setPreviewGeneration(previous => previous + 1); };
  useEffect(reset, [testing]);
  const changePoint = (id: string, patch: Partial<InvestigationPoint>) => onChange({ ...value, points: value.points.map(item => item.id === id ? { ...item, ...patch } : item) });
  const add = (x?: number, y?: number) => {
    if (value.points.length >= maxInvestigationPoints) return;
    const added = makeInvestigationPoint(value.points.length, x === undefined || y === undefined ? {} : { x, y, width: .14, height: .12 });
    onChange({ ...value, points: [...value.points, added] }); setSelected(added.id);
  };
  const duplicate = () => {
    if (!point || value.points.length >= maxInvestigationPoints) return;
    if (presetId && commit) {
      try { let id = ''; if (commit('复制互动点', draft => { id = duplicateScenePoint(draft, presetId, point.id); }, { separate: true }) !== false) { setSelected(id); setOperationError(''); } }
      catch (reason) { setOperationError(reason instanceof Error ? reason.message : String(reason)); }
      return;
    }
    const copy = makeInvestigationPoint(value.points.length, { ...point, id: makeInvestigationPoint().id, name: point.name.slice(0, 115) + ' 副本', x: Math.min(1 - point.width, point.x + .025), y: Math.min(1 - point.height, point.y + .025) });
    onChange({ ...value, points: [...value.points, copy] }); setSelected(copy.id);
  };
  const geometry = (key: 'x' | 'y' | 'width' | 'height', raw: number) => {
    if (!point || !Number.isFinite(raw)) return;
    const maximum = key === 'x' ? 1 - point.width : key === 'y' ? 1 - point.height : key === 'width' ? 1 - point.x : 1 - point.y;
    changePoint(point.id, { [key]: Math.min(maximum, Math.max(key === 'width' || key === 'height' ? .01 : 0, raw / 100)) });
  };
  return <div className="investigation-editor">
    <div className="investigation-editor-basics">
      <label><span>场景名称</span>{deferNames ? <EditorPageTextInput label="场景名称" value={value.name} onChange={name => onChange({ ...value, name })} /> : <input aria-label="场景名称" autoFocus required maxLength={120} value={value.name} onChange={event => onChange({ ...value, name: event.target.value })} />}</label>
      <label><span>画面标题</span><input aria-label="场景画面标题" maxLength={120} value={value.title ?? value.name} onChange={event => onChange({ ...value, title: event.target.value })} /></label>
      <label className="is-wide"><span>场景底图</span><UiAssetSelect project={project} kind="image" category="all" label="场景底图" value={value.backgroundAssetId} empty="无底图" assetUrl={assetUrl} onChange={backgroundAssetId => onChange({ ...value, backgroundAssetId })} /></label>
      <label className="is-wide"><span>场景说明</span><input aria-label="场景说明" maxLength={1000} value={value.description} onChange={event => onChange({ ...value, description: event.target.value })} /></label>
    </div>
    {preset && commit && <SceneParameters project={project} pageId={preset.pageId} commit={commit} />}
    <div className="investigation-editor-toolbar"><strong>场景与互动点</strong>
      <button type="button" className="small-button" disabled={testing || value.points.length >= maxInvestigationPoints} onClick={() => add()}><Plus size={14} />添加互动点</button>
      <button type="button" className={`small-button${testing ? ' is-active' : ''}`} aria-pressed={testing} onClick={() => setTesting(previous => !previous)}><ScanEye size={14} />{testing ? '返回布置' : '测试互动'}</button>
      {testing && <IconButton title="重新测试互动" onClick={reset}><RotateCcw size={14} /></IconButton>}
    </div>
    {operationError && <p role="alert">{operationError}</p>}
    <div className="investigation-editor-workspace"><div className="investigation-editor-main">
      {testing && page ? <Suspense fallback={<p role="status">正在打开场景预演…</p>}><ScenePreview key={previewGeneration} project={project} pageId={page.id} components={page.components} assetUrl={assetUrl} initialInputs={preset?.inputs} /></Suspense> : <InvestigationSceneCanvas title={value.title ?? value.name} description={value.description} backgroundAssetId={value.backgroundAssetId}
        points={value.points.map(item => ({ ...item, appearance: item.display }))} selectedId={point?.id} aspectRatio={project.width / project.height} assetUrl={assetUrl}
        testing={testing} blocked={!!finished || !!pending} detail={response?.content ?? ''}
        onSelect={setSelected} onChange={changePoint} onAdd={add} onActivate={id => {
          const clicked = value.points.find(item => item.id === id);
          if (clicked?.interaction === 'complete' && clicked.content) setPending(clicked);
          else { setResponse(clicked); if (clicked?.interaction === 'complete') setFinished('completed'); }
        }} onComplete={() => setFinished('completed')} onCancel={() => setFinished('cancelled')} />}
      {testing && !page ? <div className="investigation-test-response" aria-label="互动测试结果" role="status">
        {finished ? <><strong>{finished === 'cancelled' ? '已取消互动，剧本接收参数保持不变。' : '已完成互动'}</strong>{finished === 'completed' && <p>返回内容：{response?.result || '（空）'}<br />互动点：{response?.name || '（未选择）'}</p>}</>
          : pending ? <><p>{pending.content}</p><div className="button-row"><button type="button" onClick={() => setPending(undefined)}>留在场景</button><button type="button" onClick={() => { setResponse(pending); setPending(undefined); setFinished('completed'); }}>读完并结束互动</button></div></>
            : <span>{response ? '可继续查看其他互动点，或完成互动返回最后取得的内容。' : '点击画面中的互动点试一试。'}</span>}
      </div> : !testing && <small className="muted">拖动互动点调整位置，拖右下角调整大小；双击空白处添加。</small>}
    </div><div className="investigation-editor-sidebar">
      <div><div className="investigation-point-actions"><span>{value.points.length} 个互动点</span><IconButton title="复制互动点" disabled={testing || !point || value.points.length >= maxInvestigationPoints} onClick={duplicate}><CopyPlus size={14} /></IconButton><IconButton title="删除互动点" disabled={testing || !point} onClick={() => { if (point) onChange({ ...value, points: value.points.filter(item => item.id !== point.id) }); }}><Trash2 size={14} /></IconButton></div>
        <div className="investigation-point-list" aria-label="互动点列表">{value.points.map(item => <button type="button" key={item.id} aria-current={item.id === point?.id ? 'true' : undefined} onClick={() => setSelected(item.id)}><span>{item.name || '未命名互动点'}</span></button>)}</div>
      </div>
      {point && <fieldset className="investigation-point-fields" disabled={testing}><legend>互动点设置</legend>
        <label><span>名称</span>{deferNames ? <EditorPageTextInput key={point.id} label="互动点名称" value={point.name} onChange={name => changePoint(point.id, { name })} /> : <input aria-label="互动点名称" required maxLength={120} value={point.name} onChange={event => changePoint(point.id, { name: event.target.value })} />}</label>
        <details className="scene-detail-group" open><summary>外观与区域</summary><div>
        <label><span>显示</span><select aria-label="互动点显示方式" value={point.display} onChange={event => changePoint(point.id, { display: event.target.value as InvestigationPoint['display'], ...(deferNames && event.target.value === 'image' && !point.assetId ? { assetId: project.assets.find(asset => asset.kind === 'image')?.id } : {}) })}><option value="label">文字按钮</option><option value="image" disabled={deferNames && !point.assetId && !project.assets.some(asset => asset.kind === 'image')}>图片</option><option value="hidden">隐藏热区</option></select></label>
        {point.display === 'image' && <UiAssetSelect project={project} kind="image" category="all" value={point.assetId} label="互动点图片" assetUrl={assetUrl} onChange={assetId => changePoint(point.id, { assetId, ...(deferNames && !assetId ? { display: 'label' } : {}) })} />}
        <div className="investigation-point-geometry">{([['x', '横向'], ['y', '纵向'], ['width', '宽度'], ['height', '高度']] as const).map(([key, label]) => <label key={key}><span>{label}%</span><NumberInput aria-label={`互动点${label}`} value={Math.round(point[key] * 10000) / 100} type="number" step={.1} min={key === 'width' || key === 'height' ? 1 : 0} max={100} onChange={event => geometry(key, event.target.valueAsNumber)} /></label>)}</div>
        </div></details>
        <details className="scene-detail-group" open><summary>互动内容</summary><div>
        <label className="is-wide"><span>点击后显示</span><textarea aria-label="互动点点击后内容" maxLength={4000} rows={3} value={point.content} onChange={event => changePoint(point.id, { content: event.target.value })} /></label>
        <label className="is-wide"><span>返回内容</span><input aria-label="互动点返回内容" maxLength={1000} value={point.result} onChange={event => changePoint(point.id, { result: event.target.value })} /></label>
        <label><span>操作完成后</span><select aria-label="互动后的操作" value={point.interaction} onChange={event => changePoint(point.id, { interaction: event.target.value as InvestigationPoint['interaction'] })}><option value="inspect">留在场景</option><option value="complete">读完后结束互动</option></select></label>
        </div></details>
        {presetId && commit && onOpenEvents && <ScenePointOperations key={point.id} project={project} presetId={presetId} pointId={point.id} commit={commit} onOpenEvents={onOpenEvents} onOpenDefinition={onOpenDefinition} />}
      </fieldset>}
    </div></div>
  </div>;
}
