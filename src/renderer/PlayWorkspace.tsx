import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, CircleAlert, ExternalLink, List, LoaderCircle, LocateFixed, Pause, Play, RotateCcw, Square } from 'lucide-react';
import type { PreviewPhase, RuntimeEvent } from '../core/bridge';
import { flowNodeName, flowStepNodeId } from '../core/game-flow-graph';
import { gameFlowPhaseNames } from '../core/game-flow-schema';
import type { Diagnostic, Project } from '../core/model';
import { gamePreviewOrigin, previewLocation } from '../core/preview-origin';
import type { UiPreviewActionHandler } from '../core/ui-preview-actions';
import { BlueprintDebugPanel } from './BlueprintDebugPanel';
import type { LocateObjectEvent } from './ObjectEventOrigin';
import { canStartStoryOnly, previewRunning, previewWaiting } from './PlaySession';
import { PreviewComponentWatch } from './PreviewComponentWatch';
import { PreviewSceneWatch } from './PreviewSceneWatch';
import { previewDisplays, PreviewModeSelect } from './PreviewControls';
import { PreviewReadingControls, readingMenuNames } from './PreviewReadingControls';
import { PreviewInteractionReport, type LocateInteraction } from './PreviewInteractionReport';
import { PreviewVariableWatch, type LocatePreviewChange } from './PreviewVariableWatch';
import type { PlaySessionControls } from './usePlaySession';
import './preview-component-watch.css';

const phaseNames: Record<PreviewPhase, string> = { idle: '已停止', compiling: '准备中', starting: '启动中', running: '运行中', paused: '已暂停', failed: '试玩出错' };
type PlayLocation = ReturnType<typeof previewLocation>;

function previewPlaceholder(phase: Exclude<PreviewPhase, 'failed'>, message: string) {
  switch (phase) {
    case 'compiling':
    case 'starting': return { icon: LoaderCircle, title: message || '正在准备试玩…', detail: '返回编辑会取消本次启动。' };
    case 'running': return { icon: LoaderCircle, title: '正在等待第一帧', detail: '画面就绪后会自动显示。' };
    case 'paused': return { icon: Pause, title: '蓝图在首帧前暂停', detail: '可在蓝图调试面板单步或继续，之后会显示游戏画面。' };
    case 'idle': return { icon: Play, title: '试玩已停止', detail: '重新运行即可查看最新效果。' };
  }
}

function PreviewPlaceholder({ phase, message }: { phase: Exclude<PreviewPhase, 'failed'>; message: string }) {
  const { icon: Icon, title, detail } = previewPlaceholder(phase, message);
  return <><Icon size={30} className={Icon === LoaderCircle ? 'spin' : undefined} /><strong>{title}</strong><p>{detail}</p></>;
}

function ScriptPosition({ project, location, onLocate, position, compact = false, onLocateInteraction }: {
  project: Project; location: NonNullable<PlayLocation>; onLocate: () => void; position?: RuntimeEvent; compact?: boolean;
  onLocateInteraction?: LocateInteraction;
}) {
  const { node, index, label, speaker, text } = location;
  const interaction = node.kind === 'interaction' ? node : undefined;
  const passage = node.kind === 'passage' ? node : undefined;
  const context = !compact && passage && index >= 0;
  const adjacent = (row: number) => {
    const line = passage?.lines[row];
    if (!line) return null;
    const name = line.silent ? '无对白演出' : project.characters.find(character => character.id === line.speakerId)?.name ?? '旁白';
    return <div className="play-script-row"><small>{row + 1}</small><span>{name}</span><span>{line.silent ? '' : line.text}</span></div>;
  };
  return <section className={'play-script-position' + (compact ? ' compact' : '')} aria-label="当前剧情">
    <div className="play-script-heading"><strong>{label}</strong>
      <button className="small-button play-location" type="button" onClick={onLocate} title="暂停并回到当前剧情的编辑位置"><LocateFixed size={14} />定位到剧本</button>
    </div>
    {context && adjacent(index - 1)}
    {node.kind === 'exploration' && <div className="play-script-row play-current-line" aria-current="step">
      {!compact && <small>›</small>}
      <strong>自由探索</strong><span>{node.exits.length ? '移动到出口继续 · ' + node.exits.map(exit => exit.name).join('、') : '持续探索 · 此处不设出口'}</span>
    </div>}
    {(speaker || text || node.kind === 'choice' || interaction) && <div className="play-script-row play-current-line" aria-current="step">
      {!compact && <small>{index >= 0 ? index + 1 : '›'}</small>}
      <strong>{speaker ?? (interaction ? '点击互动' : '玩家选择')}</strong><span title={text}>{text || (interaction ? '等待点击画面' : node.kind === 'choice' ? '等待玩家选择' : '—')}</span>
    </div>}
    {interaction && position && <PreviewInteractionReport project={project} interaction={interaction} position={position} onLocate={onLocateInteraction} />}
    {context && adjacent(index + 1)}
  </section>;
}

function FailureLocations({ project, diagnostics, onLocate }: {
  project: Project; diagnostics: Diagnostic[]; onLocate: (issue: Diagnostic) => void;
}) {
  const seen = new Set<string>();
  const locations = diagnostics.flatMap(issue => {
    if (issue.severity !== 'error') return [];
    if (issue.gameFlow && !issue.nodeId) {
      const { phase, stepId } = issue.gameFlow;
      const key = ['flow', phase, stepId].join('/');
      if (seen.has(key)) return [];
      seen.add(key);
      const label = gameFlowPhaseNames[phase] + (stepId ? ' · ' + flowNodeName(project, flowStepNodeId(stepId)) : '');
      return [{ issue, key, label }];
    }
    if (!issue.nodeId) return [];
    const location = previewLocation(project, issue);
    if (!location || issue.lineId && !location.line) return [];
    const key = `${issue.nodeId}/${issue.lineId ?? ''}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ issue, key, label: location.label }];
  });
  if (!locations.length) return null;
  return <div className="play-failure-locations" role="group" aria-label="问题位置">
    {locations.map(({ key, label, issue }) => <button type="button" key={key} className="small-button" title={issue.message} onClick={() => onLocate(issue)}>
      <LocateFixed size={14} aria-hidden /><span>{label}</span><small>{issue.gameFlow && !issue.nodeId ? '定位到流程' : '定位到剧本'}</small>
    </button>)}
  </div>;
}

export function PlayWorkspace({ play, blocked, onLocate, onLocateChange, onDebugAction, onLocateObjectEvent, onLocateInteraction, diagnostics, onLocateIssue, onShowProblems }: {
  diagnostics: Diagnostic[]; onLocateIssue: (issue: Diagnostic) => void; onShowProblems: () => void;
  onLocateChange: LocatePreviewChange;
  onLocateInteraction?: LocateInteraction;
  onLocateObjectEvent?: LocateObjectEvent;
  play: PlaySessionControls; blocked: boolean; onLocate: () => void; onDebugAction: UiPreviewActionHandler;
}) {
  const { bridge, options, settings, modified, active, location, setViewportVisible, back: onBack, pause: onPause, focus: onFocus } = play;
  const { project, phase, message, position, debug, firstFramePending, revision } = play.state;
  const region = useRef<HTMLDivElement>(null), viewport = useRef<HTMLDivElement>(null), restart = useRef<HTMLButtonElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [debugOpen, setDebugOpen] = useState(false);
  const request = play.state.windowRequest;
  const windowProblem = request?.problem ?? (play.state.windowObscured ? '游戏已启动，独立窗口可能被遮挡。点击「显示游戏窗口」或按 Alt+Tab 切换。' : undefined);
  const embeddedRetry = <div className="play-retry-options">
    <button type="button" className="small-button" disabled={request?.pending} onClick={() => void play.restartEmbedded()}>改在编辑器内重新试玩</button>
    <span>从本次起点重开，未保存的进度会丢失。试玩偏好不变。</span>
  </div>;
  const [watchOpen, setWatchOpen] = useState(() => window.innerWidth >= 940);
  useEffect(() => { if (debug?.phase === 'paused') setDebugOpen(true); }, [debug?.phase]);
  const failed = phase === 'failed';
  useEffect(() => { if (failed && !blocked) restart.current?.focus({ preventScroll: true }); }, [failed, blocked]);
  const waiting = previewWaiting(phase);
  const running = previewRunning(phase);
  const beforeFirstFrame = !!firstFramePending && running;
  const display = previewDisplays[options.mode];
  const { embedded } = display;
  const menu = play.state.reading?.menu;
  const notices = running ? diagnostics.filter(issue => issue.severity === 'warning'
    && (!embedded || menu === 'title' || !issue.code?.startsWith('preview.godot.title'))) : [];
  const canFocusGame = embedded && running && !blocked && !beforeFirstFrame && debug?.phase !== 'paused';
  const activateGame = phase === 'paused' && !play.state.reading?.reviewing ? onPause : onFocus;
  const origin = gamePreviewOrigin(project, options);
  const originLabel = `${origin.label} · ${origin.storyEntry}`;
  useLayoutEffect(() => {
    const container = region.current!;
    const resize = () => {
      const bounds = container.getBoundingClientRect(), ratio = project.width / project.height;
      const width = Math.max(0, Math.min(bounds.width - 24, (bounds.height - 24) * ratio));
      const height = width / ratio;
      setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    };
    const observer = new ResizeObserver(resize); observer.observe(container); resize();
    return () => observer.disconnect();
  }, [project.width, project.height]);
  useLayoutEffect(() => {
    const target = viewport.current!, container = region.current!;
    const report = () => {
      const bounds = target.getBoundingClientRect();
      const visible = !blocked && !document.hidden && !(embedded && debugOpen && window.innerWidth < 980) && bounds.width > 0 && bounds.height > 0;
      setViewportVisible(revision, visible);
      void bridge.setPreviewViewport?.({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, visible });
    };
    report();
    window.addEventListener('resize', report);
    document.addEventListener('visibilitychange', report);
    const observer = new ResizeObserver(report);
    observer.observe(target);
    observer.observe(container);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', report);
      document.removeEventListener('visibilitychange', report);
    };
  }, [bridge, size, blocked, embedded, debugOpen, watchOpen, modified, setViewportVisible, revision]);
  useLayoutEffect(() => () => {
    setViewportVisible(revision, false);
    void bridge.setPreviewViewport?.({ x: 0, y: 0, width: 0, height: 0, visible: false });
  }, [bridge, setViewportVisible, revision]);
  return <section className="play-workspace" aria-label="实时试玩工作区" data-preview-state={phase}>
    <header className="play-toolbar">
      <div className="play-toolbar-title">
        <button type="button" className="small-button" onClick={onBack} title={waiting ? '取消启动并返回编辑' : running ? '暂停并保留本次进度' : '返回编辑'}><ArrowLeft size={15} />返回编辑</button>
        <span role="status" className={`play-phase ${phase}`}>{waiting ? <LoaderCircle size={13} className="spin" /> : <span />}{play.state.reading?.reviewing ? '对白回顾中' : phaseNames[phase]}</span>
      </div>
      <div className="play-toolbar-controls" role="group" aria-label="试玩操作">
        {active && <button type="button" className={phase === 'paused' ? 'primary' : 'small-button'} disabled={waiting} onClick={onPause} aria-keyshortcuts="F6" title={phase === 'paused' ? '继续试玩（F6）' : '暂停试玩（F6）'}>{phase === 'paused' ? <Play size={14} /> : <Pause size={14} />}{phase === 'paused' ? '继续' : '暂停'}<kbd aria-hidden>F6</kbd></button>}
        {!failed && <button type="button" className={!active || modified ? 'primary' : 'small-button'} disabled={waiting} onClick={() => void play.restart()} aria-keyshortcuts="F5" title="用最新编辑内容从本次起点重新运行（F5）"><RotateCcw size={14} />重新运行<kbd aria-hidden>F5</kbd></button>}
        {active && <button type="button" className="small-button play-stop" onClick={() => void play.stop()} aria-label="停止试玩（Shift+F5）" aria-keyshortcuts="Shift+F5" title="停止试玩，不保留进度（Shift+F5）"><Square size={13} />停止<kbd>Shift+F5</kbd></button>}
      </div>
      <div className="play-toolbar-inspection" role="group" aria-label="试玩辅助工具">
        <button type="button" className="small-button" aria-pressed={watchOpen && !debugOpen} onClick={() => { if (debugOpen) { setDebugOpen(false); setWatchOpen(true); } else setWatchOpen(value => !value); }}><List size={14} />运行状态</button>
        <button type="button" className="small-button play-debug-toggle" aria-pressed={debugOpen} onClick={() => setDebugOpen(value => !value)}>蓝图调试</button>
      </div>
    </header>
    {modified && <div className="play-modified" role="status">当前画面还没有应用最新修改。按 F5 从本次起点重新运行。</div>}
    <div className={'play-body' + (debugOpen ? ' debug-open' : '')}>
      <div className={'play-screen' + (embedded ? ' play-godot-screen' : '')}>
        <div className="play-canvas-region" ref={region}>
          <div className={`play-viewport ${phase}`} ref={viewport} style={size} data-present={embedded && running && !beforeFirstFrame}
            aria-label={embedded ? '游戏画面' : undefined} role={canFocusGame ? 'button' : undefined} tabIndex={canFocusGame ? 0 : undefined}
            onClick={canFocusGame ? activateGame : undefined} onKeyDown={event => { if (canFocusGame && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); activateGame(); } }} />
          {failed ? <div className="play-session-container play-placeholder">
            <section className="play-session play-failure" aria-label="试玩遇到问题">
              <h2><CircleAlert size={20} />Godot 试玩遇到问题</h2>
              <p role="alert">{message}</p>
              <FailureLocations project={project} diagnostics={diagnostics} onLocate={onLocateIssue} />
              <div className="play-failure-actions">
                {canStartStoryOnly(options, diagnostics) && <button type="button" className="primary" title="从剧情入口开始，跳过启动、标题和结束页" onClick={() => void play.storyOnly()}><Play size={14} />仅试玩剧情</button>}
                <button type="button" className="small-button" onClick={onShowProblems}>返回编辑并查看问题</button>
              </div>
              <div className="play-retry-options">
                <PreviewModeSelect label="试玩显示方式" preferred={options.mode} onChange={mode => settings.update({ mode })} />
                <button ref={restart} type="button" className="primary" onClick={() => void play.restart()} aria-keyshortcuts="F5" title="用最新编辑内容从本次起点重试（F5）"><RotateCcw size={14} />重试试玩</button>
              </div>
            </section>
          </div> : (!running || beforeFirstFrame) ? <div className="play-placeholder">
            <PreviewPlaceholder phase={phase} message={message} />
          </div> : !embedded && <div className="play-session-container">
            <section className="play-session" aria-label="独立窗口试玩">
              <div className="play-session-heading">
                <div><span>{phase === 'paused' ? '独立窗口已暂停' : '游戏正在独立窗口中运行'}</span><h2>{project.name}</h2></div>
                <button type="button" className="primary" onClick={() => void onFocus()} disabled={request?.pending} aria-busy={!!request?.pending} aria-label="显示游戏窗口" title="将游戏窗口带到前面，不改变暂停状态">
                  {request?.pending ? <><LoaderCircle size={15} className="spin" />正在显示…</> : <><ExternalLink size={15} />显示游戏窗口</>}
                </button>
              </div>
              {windowProblem ? <div className="play-window-problem" role="alert">
                <span>{windowProblem}</span>
                {embeddedRetry}
              </div> : <details className="play-window-help" key={revision}>
                <summary>找不到游戏窗口？</summary>
                <span>按 Alt+Tab 切换到游戏，可保留当前进度。</span>
                {embeddedRetry}
              </details>}
              {!menu && location ? <ScriptPosition project={project} location={location} onLocate={onLocate} position={position} onLocateInteraction={onLocateInteraction} /> : <div className="play-no-position">
                <strong>{menu ? readingMenuNames[menu] : origin.kind === 'story' ? '等待剧情位置' : '尚未进入剧情'}</strong>
                {!menu && <p>{origin.kind === 'story' ? '游戏上报位置后，这里会显示正在演出的对白。' : '开始游戏后，这里会跟随剧情显示台词，可以直接定位到剧本。'}</p>}
              </div>}
              <p className="play-session-tip">{play.state.reading?.reviewing ? '在游戏窗口按 L 或 Esc 返回剧情。'
                : phase === 'paused' ? '进度已保留。按 F6 继续，或返回编辑修改剧本。' : '返回编辑会暂停游戏并保留进度。'}</p>
            </section>
          </div>}
        </div>
        {!blocked && bridge.controlPreviewReading && <PreviewReadingControls state={play.state} onRequest={play.controlReading} />}
        <div className="play-hint"><span>Godot 4 · {project.width} × {project.height} · {display.name}</span>
          <span className="play-line-origin" title={originLabel}>{originLabel}</span>
          {embedded && running && !beforeFirstFrame && <span className="play-input-hint">{debug?.phase === 'paused' ? '蓝图暂停 · 可单步或按 F6 继续' : play.state.reading?.reviewing ? 'L 或 Esc 返回剧情' : phase === 'paused' ? '按 F6 继续试玩' : '点击画面操作 · Shift+F1 返回编辑器控制'}</span>}
        </div>
      </div>
      {debugOpen && <div className="play-debug-pane"><BlueprintDebugPanel key={play.state.revision} project={project} bridge={bridge} snapshot={debug} active={active}
        enabled={settings.values.blueprintDebug} onEnabled={blueprintDebug => settings.update({ blueprintDebug })}
        points={settings.values.blueprintBreakpoints} onPoints={blueprintBreakpoints => settings.update({ blueprintBreakpoints })}
        onAction={onDebugAction} onLocateObjectEvent={onLocateObjectEvent} onClose={() => setDebugOpen(false)}/></div>}
      <aside id="play-watch" className="play-watch" hidden={!watchOpen || debugOpen} aria-label="试玩运行状态">
        <h3>预览起点</h3><div className="play-origin" role="note" aria-label="预览起点" data-preview-origin={origin.kind}>
          <strong>{origin.label}</strong><p>{origin.detail}</p><span>{origin.kind === 'story' ? '剧情起点' : '新游戏后的剧情入口'}：{origin.storyEntry}</span>
        </div>
        {embedded && !failed && <><h3>运行位置</h3>{menu ? <p className="play-note">{readingMenuNames[menu]}</p> : location ? <ScriptPosition project={project} location={location} onLocate={onLocate} position={position} onLocateInteraction={onLocateInteraction} compact /> : <p className="play-note">尚未进入剧情。</p>}</>}
        {notices.length > 0 && <><h3>试玩提示</h3><p className="play-note">{notices[0].message}</p>
          {notices.length > 1 && <p className="play-note">还有 {notices.length - 1} 条提示，可在底部问题栏查看。</p>}</>}
        {running && !menu && position?.sceneWorld && <PreviewSceneWatch project={project} position={position} world={position.sceneWorld} />}
        {running && <PreviewComponentWatch key={`components-${revision}`} project={project} position={position}
          paused={phase === 'paused' || debug?.phase === 'paused' || !!play.state.reading?.reviewing} blocked={blocked} onAction={onDebugAction} />}
        {!failed && !menu && <PreviewVariableWatch key={revision} project={project} watch={play.state.variableWatch} position={position}
          onToggle={variableId => play.toggleVariable(revision, variableId)} onLocate={onLocateChange} />}
        {!failed && <p className="play-note play-storage-hint">本机试玩存档按起点保留，独立于玩家存档。</p>}
      </aside>
    </div>
  </section>;
}
