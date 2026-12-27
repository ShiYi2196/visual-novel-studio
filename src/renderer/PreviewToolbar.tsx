import { LoaderCircle, Pause, Play, RotateCcw, Square } from 'lucide-react';
import type { Project } from '../core/model';
import { previewInteractionStart } from '../core/preview-origin';
import { IconButton } from './IconButton';
import { previewLineStart } from './PlaySession';
import type { PlaySessionControls } from './usePlaySession';

type ToolbarControls = Pick<PlaySessionControls, 'active' | 'state' | 'resume' | 'start' | 'restart' | 'pause' | 'stop'>;

export function PreviewToolbar({ play, busy, project, nodeId, lineId }: {
  play: ToolbarControls; busy: string; project: Project; nodeId?: string; lineId?: string;
}) {
  const { active, state } = play;
  const line = previewLineStart(project, nodeId, lineId);
  const interaction = previewInteractionStart(project, nodeId);
  const exploration = nodeId && project.nodes.find(node => node.id === nodeId && node.kind === 'exploration');
  return <>
    <button type="button" className="primary preview-button" aria-label={active ? '返回试玩画面' : undefined}
      title={active ? '回到上次画面并继续，保留本次进度（F6）' : '运行最新内容（F5）'} disabled={!!busy}
      onClick={() => active ? void play.resume() : void play.start()}>
      {busy === '启动试玩' ? <LoaderCircle size={16} className="spin" /> : <Play size={16} />}
      {active ? '返回试玩' : '试玩'}
    </button>
    {exploration ? <button type="button" className="small-button preview-line-start" disabled={!!busy}
      title={'以初始状态直接进入「' + exploration.name + '」，仅本次有效。'}
      onClick={() => void play.start({ entryId: exploration.id, variables: {} })}>试玩探索</button>
      : interaction ? <button type="button" className="small-button preview-line-start" disabled={!!busy}
      title={`${interaction.label} · ${interaction.detail}仅本次有效。`} onClick={() => void play.start(interaction.start)}>试玩互动</button>
      : <button type="button" className="small-button preview-line-start" disabled={!!busy || !line}
      title={line ? `${active ? '重新运行' : '从本句开始试玩'} · ${line.label}（仅本次）` : '请先在剧本中选择一行台词'}
      onClick={() => { if (line) void play.start(line.start); }}>从本句</button>}
    {active && <>
      <IconButton title="从本次起点重新运行最新内容（F5）" disabled={!!busy} onClick={() => void play.restart()}><RotateCcw size={15} /></IconButton>
      {state.phase === 'running' && <IconButton title="暂停试玩（F6）" onClick={() => void play.pause()}><Pause size={15} /></IconButton>}
      <IconButton title="停止试玩（Shift+F5）" onClick={() => void play.stop()}><Square size={14} /></IconButton>
    </>}
  </>;
}
