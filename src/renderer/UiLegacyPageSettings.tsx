import { useMemo, useState } from 'react';
import { ArrowUpRight, History } from 'lucide-react';
import type { Project, UiComponent, UiPageAppearance } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { clearUiLegacyPageSetting, canMoveLegacyUiPageSound, moveLegacyUiPageSound, uiLegacyPageSettings, type UiLegacyPageSetting } from '../core/ui-page-settings-authoring';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiStageViewportSettings } from './UiStageViewportSettings';
import type { Commit } from './editor';

const labels = {
  background: '页面背景', appearance: '页面外观与音效', stageViewport: '演出区域',
  showGraph: '显示蓝图绑定', native: '系统默认内容', quickMenu: '底部快捷菜单', motion: '弹窗进出场动效',
} satisfies Record<UiLegacyPageSetting, string>;

const appearanceLabels = {
  fontSize: '默认字号', fontAssetId: '默认字体', textColor: '文字色', accent: '强调色', hoverSoundId: '按钮悬停音效', clickSoundId: '按钮点击音效',
} satisfies Record<keyof UiPageAppearance, string>;

const motionLabels = { none: '无', fade: '淡入淡出', scale: '中心缩放弹出', slide: '上浮滑入' } as const;

export function UiLegacyPageSettings({ project, pageId, components, commit, overlay, stageCanvas, disabled, onOpenGraph, onOpenObject }: {
  project: Project; pageId: string; components: UiComponent[]; commit: Commit; overlay: boolean; disabled?: boolean;
  stageCanvas?: { editing: boolean; toggle: () => void; locateObject?: (id: string) => void };
  onOpenGraph: (id: string) => void; onOpenObject?: (id: string) => void;
}) {
  const [notice, setNotice] = useState('');
  const info = useMemo(() => uiLegacyPageSettings(project, pageId), [project, pageId]);
  if (!info?.items.length) return null;

  const { items, local, background, appearance, motion, showGraph } = info;
  const names = new Map(project.assets.map(asset => [asset.id, asset.name]));
  const assetName = (id: string) => names.get(id) ?? `素材已丢失（${id}）`;
  const savedGraph = showGraph && projectGraphs(project).find(graph => graph.id === showGraph);
  const clear = (key: UiLegacyPageSetting) => {
    try {
      setNotice('');
      commit(`清除旧版${labels[key]}`, draft => clearUiLegacyPageSetting(draft, pageId, key), { separate: true });
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const clearButton = (key: UiLegacyPageSetting, label = `清除旧版${labels[key]}`, forceLocal = false) => {
    if (!local.has(key) && !forceLocal) return <small className="ui-page-legacy-source">继承配置 · 仅在来源方案可清除</small>;
    return <button type="button" className="text-button" disabled={disabled} onClick={() => clear(key)}>{label}</button>;
  };
  const moveSound = () => {
    try {
      setNotice('');
      let memberId = '';
      const result = commit('转入页面交互音效组件', draft => { memberId = moveLegacyUiPageSound(draft, pageId); }, { separate: true });
      if (result !== false && memberId) onOpenObject?.(memberId);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const entry = (key: UiLegacyPageSetting) => {
    switch (key) {
      case 'stageViewport': return <div className="ui-page-legacy-stage">
        <UiStageViewportSettings project={project} components={components} commit={commit} canvas={stageCanvas} />
        {local.has(key) && clearButton(key, '清除本方案旧版演出区域')}
      </div>;
      case 'background': return <div className="ui-page-legacy-item">
        <strong>{labels[key]}</strong>
        <dl>{background?.backgroundId && <div><dt>背景图片</dt><dd>{assetName(background.backgroundId)}</dd></div>}{background?.background && <div><dt>底色</dt><dd>{background.background}</dd></div>}{background?.backgroundOpacity !== undefined && <div><dt>不透明度</dt><dd>{Math.round(background.backgroundOpacity * 100)}%</dd></div>}</dl>
        {overlay && <small className="ui-page-legacy-source">旧背景在覆盖层中不绘制</small>}
        {clearButton(key)}
      </div>;
      case 'appearance': return <div className="ui-page-legacy-item">
        <strong>{labels[key]}</strong>
        <dl>{(Object.keys(appearanceLabels) as (keyof UiPageAppearance)[]).map(field => {
          const value = appearance[field];
          if (value === undefined) return null;
          return <div key={field}><dt>{appearanceLabels[field]}</dt><dd>{typeof value === 'number' || field === 'accent' || field === 'textColor' ? value : value ? assetName(value) : field === 'fontAssetId' ? '内置字体' : '不播放'}</dd></div>;
        })}</dl>
        <div className="ui-page-legacy-actions">{canMoveLegacyUiPageSound(project, pageId) && <button type="button" className="text-button" disabled={disabled} onClick={moveSound}>转入页面交互音效组件</button>}{clearButton(key, '清除本页外观与音效覆盖')}</div>
      </div>;
      case 'showGraph': return <div className="ui-page-legacy-item">
        <strong>{labels[key]}</strong>
        {savedGraph ? <button type="button" className="ui-page-index-row" title={savedGraph.name} onClick={() => onOpenGraph(savedGraph.id)}><span>{savedGraph.name}</span><ArrowUpRight size={13} aria-hidden="true" /></button> : <small className="ui-page-legacy-source">原蓝图已缺失</small>}
        {clearButton(key, '解除旧版显示蓝图绑定')}
      </div>;
      case 'native': return <div className="ui-page-legacy-item"><strong>{labels[key]}</strong><small className="ui-page-legacy-source">{info.nativeInherited ? '沿用 · ' : ''}显示 Ren’Py 系统内容</small>{clearButton(key, '停用系统默认内容', true)}</div>;
      case 'quickMenu': return <div className="ui-page-legacy-item"><strong>{labels[key]}</strong><small className="ui-page-legacy-source">{info.quickMenuInherited ? '沿用 · ' : ''}显示 Ren’Py 底部快捷菜单</small>{clearButton(key, '停用系统快捷菜单', true)}</div>;
      case 'motion': return motion && <div className="ui-page-legacy-item">
        <strong>{labels[key]}</strong><small className="ui-page-legacy-source">{motionLabels[motion.preset]} · {motion.duration} 秒</small>
        {motion.windowId && <small className="ui-page-legacy-source">窗口：{components.find(component => component.id === motion.windowId)?.name ?? '原对象已缺失'}</small>}
        {clearButton(key, '清除旧版弹窗动效')}
      </div>;
    }
  };
  return <UiPropertyGroup id="page-legacy-settings" title="旧版兼容配置" icon={<History size={15} />} summary={`${items.length} 项`} lazy>
    <fieldset className="ui-page-fieldset ui-page-legacy" disabled={disabled}>
      {items.map(key => <section key={key} data-page-legacy-setting={key}>{entry(key)}</section>)}
      {notice && <p role="alert" className="ui-page-help">{notice}</p>}
    </fieldset>
  </UiPropertyGroup>;
}
