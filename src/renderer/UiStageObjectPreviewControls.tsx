import type { Project } from '../core/model';
import './ui-stage-object-preview.css';

export interface StagePreviewSelection {
  minigameId: string;
  nodeId?: string;
  lineId?: string;
}

export function UiStageObjectPreviewControls({ project, pageId, selection, onChange }: {
  project: Project;
  pageId: string;
  selection: StagePreviewSelection;
  onChange: (selection: StagePreviewSelection) => void;
}) {
  const games = project.minigames.filter(game => game.uiPageId === pageId && game.mode === 'blueprint' && game.stageObjects !== undefined);
  if (!games.length) return null;
  const passages = project.nodes.filter(node => node.kind === 'passage');
  const passage = passages.find(node => node.id === selection.nodeId);
  const game = games.find(item => item.id === selection.minigameId);
  return <div className="ui-stage-object-preview-controls" aria-label="舞台玩法测试设置">
    <label><span>舞台玩法</span><select aria-label="舞台玩法预演" value={game?.id ?? ''} onChange={event => onChange({ ...selection, minigameId: event.target.value })}>
      <option value="">仅预演页面</option>
      {games.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    {game && <>
      <label><span>参考段落</span><select aria-label="舞台参考段落" value={passage?.id ?? ''} onChange={event => {
        const next = passages.find(item => item.id === event.target.value);
        onChange({ ...selection, nodeId: next?.id, lineId: next?.lines[0]?.id });
      }}><option value="">默认剧情示例</option>{passages.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {passage && <label><span>参考台词</span><select aria-label="舞台参考台词" value={selection.lineId ?? passage.lines[0]?.id ?? ''} onChange={event => onChange({ ...selection, lineId: event.target.value })}>
        {passage.lines.map((line, index) => <option key={line.id} value={line.id}>{index + 1}. {line.text.slice(0, 70) || '（无正文）'}</option>)}
      </select></label>}
      <p>使用这句结束时的舞台；只运行当前玩法，不推进剧本或改写作品。切换参考台词会重新开始。</p>
    </>}
  </div>;
}
