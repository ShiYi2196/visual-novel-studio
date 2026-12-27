import { useContext, useMemo } from 'react';
import { Eye, EyeOff, LocateFixed } from 'lucide-react';
import { gameRuntimeVisualPage } from '../core/game-runtime';
import type { Project } from '../core/model';
import type { StoryHudScene } from '../core/story-hud';
import type { OpenGameRuntime } from './game-runtime-navigation';
import { ParameterNavigation } from './ParameterNavigation';

export interface StoryHudPanel {
  scene?: StoryHudScene;
  interfaceVisible: boolean;
  filter?: 'all' | 'hidden';
  setFilter: (filter?: 'all' | 'hidden') => void;
}

interface Props extends StoryHudPanel {
  project: Project;
  enableCanvas: () => boolean;
  openRuntime: OpenGameRuntime;
  busy: boolean;
}

export function StoryHudInspector({ scene, interfaceVisible, openRuntime, busy, filter, setFilter, project, enableCanvas }: Props) {
  const openParameters = useContext(ParameterNavigation);
  const onlyHidden = filter === 'hidden';
  const items = useMemo(() => scene?.inspect() ?? [], [scene]);
  if (!items.length) {
    const page = gameRuntimeVisualPage(project);
    const missing = project.gameRuntime?.pageId && !page;
    return <section className="story-hud-inspector" aria-label="本句常驻控件">
      {missing ? <p role="alert">常驻画布已不存在，请先恢复对应页面。</p> : <>
        <p>常驻控件可跨场景显示。要显示金币或好感度，在参数集中选中参数，点「显示在游戏画面」。</p>
        <div className="story-hud-heading">
          {openParameters && <button type="button" className="small-button" disabled={busy} onClick={() => openParameters()}>打开参数集</button>}
          <button type="button" className="text-button" disabled={busy} onClick={() => {
            if (page || enableCanvas()) openRuntime({ pageView: 'design' });
          }}>{page ? '编辑画布' : project.gameRuntime?.objects.length ? '启用常驻画布' : '新建空白画布'}</button>
        </div>
      </>}
    </section>;
  }
  const shown = interfaceVisible ? items.filter(item => item.visible).length : 0;
  const hidden = items.length - shown;
  return <section className="story-hud-inspector" aria-label="本句常驻控件">
    <div className="story-hud-heading">
      <span aria-live="polite">显示 {shown} · 隐藏 {hidden}</span>
      <label><input type="checkbox" checked={onlyHidden} disabled={!hidden && !onlyHidden}
        onChange={event => setFilter(event.target.checked ? 'hidden' : 'all')} />只看隐藏</label>
      <button type="button" className="text-button" disabled={busy} onClick={() => openRuntime({ pageView: 'design' })}>编辑画布</button>
    </div>
    {!interfaceVisible && <p>本句隐藏了整个界面，常驻控件也会一起隐藏。</p>}
    {onlyHidden && !hidden ? <p>本句没有隐藏的控件。</p> :
      <div className="story-hud-members">{items.map(item => {
        const visible = interfaceVisible && item.visible;
        if (onlyHidden && visible) return null;
        const Icon = visible ? Eye : EyeOff;
        return <button type="button" disabled={busy} key={item.id} data-hud-member={item.id} data-visible={visible}
          title={'在常驻画布定位「' + item.name + '」的' + item.kind}
          onClick={() => openRuntime({ uiComponentId: item.id, pageView: 'design' })}>
          <span className="story-hud-state"><Icon aria-hidden="true" size={14} />{visible ? '显示' : '隐藏'}</span>
          <span className="story-hud-caption">
            <span>{item.name}{item.name !== item.kind && <small>{item.kind}</small>}</span>
            {item.details.length > 0 && <span>{item.details.join('；')}</span>}
          </span>
          <LocateFixed size={14} aria-hidden="true" />
        </button>;
      })}</div>}
  </section>;
}
