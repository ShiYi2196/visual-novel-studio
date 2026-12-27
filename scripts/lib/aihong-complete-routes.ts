import assert from 'node:assert/strict';
import { targets, type Project, type StoryNode } from '../../src/core/model';

// 这是正式样本的独立验收预期，不是产品路由器。不能从最终结局反推玩家选过的端口。
export type Pick = 1 | 2;
export type Ending = 'dream' | 'boat' | 'shelter';
export const endingNames = { dream: '惊梦未醒', boat: '远舟', shelter: '灯火暂安' } as const;
export const desktopPicks: readonly (readonly Pick[])[] = [[2, 1, 2], [1, 2, 2, 1], [2, 2, 1, 1], [1, 1, 1, 2], [2, 1, 1, 1]];
export type Edge = { from: string; port: string; to: string };
export type ExpectedRoute = { code: string; choices: readonly Pick[]; ending: Ending; nodes: string[]; edges: Edge[]; caut: number; knowsRoad: boolean };

export function expectedRoute(project: Project, choices: readonly Pick[]): ExpectedRoute {
  assert.ok(choices.every(pick => pick === 1 || pick === 2));
  const [wine, road, room, future] = choices, cautious = wine === 1, scouted = cautious && room === 2;
  const dream = room === 2 && !cautious, knowsRoad = road === 1 || scouted;
  assert.equal(choices.length, dream ? 3 : 4, '选择序列提前结束或在结局后仍有输入。');
  const ending: Ending = dream ? 'dream' : future === 1 && knowsRoad ? 'boat' : 'shelter';
  const card = `ai_ending_${ending}`;
  const nodes = ['start', 'ai_title_one', 'ai_title_one_record_progress', 'opening', 'ai_choice_wine',
    ...(cautious ? ['ai_gain_caution'] : []), 'ai_wine_dream', 'ai_memory', 'ai_city', 'ai_choice_route',
    ...(road === 1 ? ['ai_remember_route', 'ai_route_note'] : []), 'ai_return_home', 'ai_title_two', 'ai_title_two_record_progress', 'ai_home', 'ai_choice_room',
    ...(room === 1 ? ['ai_left_room'] : ['ai_right_room', 'ai_check_caution', ...(scouted ? ['ai_scout_route', 'ai_scout_safe'] : [])]),
    ...(dream ? ['ai_bad_prelude'] : ['ai_child', 'ai_choice_future', ...(future === 1 ? ['ai_check_route', ...(knowsRoad ? ['ai_boat'] : ['ai_no_route', 'ai_shelter'])] : ['ai_shelter'])]),
    `${card}_record_reached`, card, `${card}_return_title`];
  assert.equal(project.entryId, nodes[0]);
  const byId = new Map(project.nodes.map(node => [node.id, node])); let pickIndex = 0;
  const edges = nodes.slice(0, -1).map((id, index) => {
    const node = byId.get(id); assert.ok(node, '正式工程缺少节点：' + id);
    let port: string;
    switch (node.kind) {
      case 'choice': { assert.equal(node.choices.length, 2); const opt = node.choices[choices[pickIndex++] - 1]; assert.ok(opt && !opt.condition && opt.text.trim()); port = opt.id; break; }
      case 'condition': port = (id === 'ai_check_caution' ? cautious : knowsRoad) ? 'yes' : 'no'; break;
      case 'jump': port = 'target'; break;
      case 'start': case 'set': case 'passage': port = 'next'; break;
      default: throw new Error('未定义的验收节点类型：' + node.kind);
    }
    const to = nodes[index + 1]; assert.equal(targets(node).find(e => e.port === port)?.target, to, `${id} / ${port} 的正式连线改变。`);
    return { from: id, port, to };
  });
  assert.equal(pickIndex, choices.length); assert.equal(byId.get(nodes.at(-1)!)?.kind, 'end');
  return { code: choices.join(''), choices, ending, nodes, edges, caut: Number(cautious), knowsRoad };
}
export function allPicks(): Pick[][] {
  const picks: Pick[][] = [];
  for (const wine of [1, 2] as const) for (const road of [1, 2] as const) for (const room of [1, 2] as const) {
    if (room === 2 && wine === 2) picks.push([wine, road, room]);
    else for (const future of [1, 2] as const) picks.push([wine, road, room, future]);
  }
  return picks;
}
export const edgeKey = (edge: Edge) => JSON.stringify([edge.from, edge.port, edge.to]);
export function requireFullGraph(project: Project, routes: readonly { nodes: readonly string[]; edges: readonly Edge[] }[]) {
  const actualNodes = [...new Set(routes.flatMap(r => r.nodes))].sort(), actualEdges = [...new Set(routes.flatMap(r => r.edges.map(edgeKey)))].sort();
  const declared = project.nodes.flatMap(node => targets(node).map(({ port, target }) => { assert.ok(target, '正式样本含未连接的端口。'); return edgeKey({ from: node.id, port, to: target }); })).sort();
  assert.equal(project.nodes.length, 38); assert.equal(declared.length, 41);
  assert.deepEqual(actualNodes, project.nodes.map(n => n.id).sort(), '未完整覆盖所有真实节点。');
  assert.deepEqual(actualEdges, declared, '未完整覆盖每个选择／条件端口及其真实目标。');
  return { nodeCount: actualNodes.length, edgeCount: actualEdges.length, nodeIds: actualNodes, portEdges: actualEdges.map(key => JSON.parse(key) as [string, string, string]) };
}
export function getNode(project: Project, id: string): StoryNode { const node = project.nodes.find(n => n.id === id); assert.ok(node, id); return node; }
export function variableWitnesses(route: ExpectedRoute, at: string) {
  const index = route.nodes.indexOf(at); assert.ok(index >= 0);
  const passed = (id: string) => { const p = route.nodes.indexOf(id); return p !== -1 && p < index; };
  return { project: { ai_caution: Number(passed('ai_gain_caution')), ai_route_known: passed('ai_remember_route') || passed('ai_scout_route') },
    player: { ai_chapter_progress: passed('ai_title_two_record_progress') ? 2 : Number(passed('ai_title_one_record_progress')),
      ...Object.fromEntries((Object.keys(endingNames) as Ending[]).map(ending => [`ai_ending_${ending}_reached`, passed(`ai_ending_${ending}_record_reached`)])) } };
}
