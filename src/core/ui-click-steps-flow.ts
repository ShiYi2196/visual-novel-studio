import { projectGraphs } from './project-resources';
import { resolveStoryEntry } from './story-entry';
import { effectiveUiTheme, type Project, type UiComponent } from './model';
import { uiActionModuleEntry, uiActionModuleProblem } from './ui-action-module';
import { uiActionAvailable } from './ui-availability';
import { findUiClickPlan, uiClickDialogActions, uiClickDialogPassOption, uiClickStepBranches, uiClickStepLabel } from './ui-click-steps';
import type { UiClickPlan, UiClickStep } from './ui-interaction-stack-schema';
import { dataDialogTransferProblem } from './ui-interaction-transfer';
import type { UiFlowRoute, UiFlowRoutePath, UiFlowRouteStep, UiFlowTarget } from './ui-page-flow';
import { uiActionPages } from './ui-page-catalog';
import { uiPageOpeningPresets } from './ui-page-opening';
import { uiStoryPlaybackProblems, uiStoryPlaybackTarget } from './ui-story-playback-target';
import type { NewGameOptions } from './new-game-schema';

type AnalyzeGraph = (graphId: string, nodeId: string | undefined, trigger: UiFlowRouteStep) => { routes: UiFlowRoute[]; analysis: { limited: boolean } };
const maxPaths = 4, maxSteps = 32, maxVisits = 2048;

export function uiFlowActionTarget(action: UiComponent['action'], newGame?: NewGameOptions): UiFlowTarget | undefined {
  if (!action) return;
  if (action === 'start' && newGame && (newGame.target || newGame.graphId)) return { kind: 'system', action, newGame: { target: newGame.target, graphId: newGame.graphId } };
  if (action === 'start' || action === 'mainMenu' || action === 'quit' || action === 'return') return { kind: 'system', action };
  const page = uiActionPages[action];
  if (page) return { kind: 'page', pageId: 'ui:' + page, ...(action === 'save' || action === 'load' ? { saveMode: action } : {}) };
}

function append(path: UiFlowRoutePath, ...rest: UiFlowRouteStep[]): UiFlowRoutePath {
  const all = [...path.steps, ...rest];
  return { ...path, steps: all.length <= maxSteps ? all : [all[0], ...all.slice(1 - maxSteps)],
    conditional: path.conditional || rest.some(step => step.kind === 'condition'),
    sequential: path.sequential || rest.some(step => step.kind === 'sequence' || step.order !== undefined),
    dynamic: path.dynamic || rest.some(step => step.kind === 'dynamic'), limited: path.limited || all.length > maxSteps };
}

export function projectUiClickPlanFlow(project: Project, pageId: string | undefined, plan: UiClickPlan, trigger: UiFlowRouteStep, analyzeGraph: AnalyzeGraph, visit = () => true) {
  const routes = new Map<string, UiFlowRoute>(), graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph])), theme = effectiveUiTheme(project.ui);
  let visits = 0, limited = false;
  const add = (found: UiFlowRoute, path: UiFlowRoutePath) => {
    if (path.limited) limited = true;
    const key = JSON.stringify([found.target, found.graphId, found.nodeId, found.opening]);
    const previous = routes.get(key);
    if (!previous) { routes.set(key, { ...found, paths: [path] }); return; }
    if (previous.paths!.some(item => JSON.stringify(item) === JSON.stringify(path))) return;
    if (previous.paths!.length < maxPaths) previous.paths!.push(path);
    else previous.pathsLimited = limited = true;
  };
  const representativePaths = (paths: UiFlowRoutePath[]) => {
    const unique = Array.from(new Map(paths.map(path => [JSON.stringify(path), path])).values());
    if (unique.length > maxPaths) limited = true;
    return unique.slice(0, maxPaths);
  };
  const walk = (rows: readonly UiClickStep[], initial: UiFlowRoutePath[], active: ReadonlySet<string>, depth = 0): UiFlowRoutePath[] => {
    let paths = initial;
    for (const [index, step] of rows.entries()) {
      if (!paths.length || visits >= maxVisits) { if (visits >= maxVisits) limited = true; break; }
      if (step.enabled === false) continue;
      const next: UiFlowRoutePath[] = [];
      const states = paths.slice();
      const label = uiClickStepLabel(project, step);
      const position = { kind: 'sequence' as const, label, order: index + 1 };
      const branches = uiClickStepBranches(step);
      for (const previous of states) {
        if (++visits > maxVisits || !visit()) { limited = true; return []; }
        const path = append(previous, position);
        const conditional = (label: string) => append(path, { kind: 'condition', label });
        if (step.kind === 'stop') continue;
        if (step.kind === 'condition') {
          const stack = step.condition;
          const literal = stack.base.kind === 'literal' && typeof stack.base.value === 'boolean' && !stack.modifiers?.some(item => item.enabled !== false) ? stack.base.value : undefined;
          if (branches.length && depth < 16) {
            for (const branch of branches) if (literal === undefined || literal === branch.value) {
              next.push(...walk(branch.steps, [conditional(branch.value ? '条件满足时' : '条件不满足时')], active, depth + 1));
            }
          } else if (branches.length) limited = true;
          else if (literal !== false) next.push(conditional('条件满足后继续'));
        } else if (step.kind === 'dialog') {
          if (dataDialogTransferProblem(project, step.pageId)) { limited = true; continue; }
          add({ target: { kind: 'page', pageId: step.pageId }, label, opening: uiPageOpeningPresets.dialog.value }, path);
          const actions = uiClickDialogActions(project, step.pageId);
          if (branches.length && depth < 16) {
            for (const branch of branches) {
              const result = actions.find(action => action.id === branch.value);
              if (result) next.push(...walk(branch.steps, [conditional(`弹窗正常关闭并选择「${result.label}」时`)], active, depth + 1));
            }
          } else if (branches.length) limited = true;
          else {
            const result = uiClickDialogPassOption(project, step.pageId, step.passActionId);
            if (result) next.push(conditional(`弹窗完成并返回放行结果「${result.label}」后继续`));
          }
        } else if (step.kind === 'sequence') {
          next.push(...walk(step.steps, [path], active, depth + 1));
        } else if (step.kind === 'playStory') {
          if (uiStoryPlaybackProblems(project, step).length) { limited = true; continue; }
          const nodeId = step.entry ? resolveStoryEntry(project, step.entry).node?.id : uiStoryPlaybackTarget(project, step.nodeId ?? (step.target?.base.kind === 'resource' ? step.target.base.id : undefined))?.id;
          if (nodeId) add({ target: { kind: 'story', nodeId, mode: step.mode }, label }, path);
          else limited = true;
          if (step.mode === 'call') next.push(append(path, ...(!nodeId ? [{ kind: 'dynamic' as const, label: '运行时读取剧情位置' }] : []), { kind: 'wait', label: '剧情返回且原页面仍有效时继续' }));
        } else if (step.kind === 'plan') {
          const target = findUiClickPlan(project.ui, step.planId);
          if (!target?.reusable || active.has(target.id) || active.size >= 32) { limited = true; continue; }
          next.push(...walk(target.steps, [path], new Set([...active, target.id]), depth));
        } else if (step.kind === 'builtin' || step.kind === 'finishDialog') {
          if (step.kind === 'builtin' && !uiActionAvailable(theme, step.action)) { limited = true; continue; }
          if (step.kind === 'finishDialog' && pageId && (dataDialogTransferProblem(project, pageId) || !uiClickDialogActions(project, pageId).some(action => action.id === step.actionId))) { limited = true; continue; }
          const target = step.kind === 'builtin' ? uiFlowActionTarget(step.action, step.newGame) : { kind: 'system' as const, action: 'return' as const };
          if (target) add({ target, label }, path);
          if (step.kind === 'builtin' && step.action === 'start') continue;
          next.push(target ? conditional(step.kind === 'finishDialog' ? '关闭请求未中断原页面时才可能继续' : '原按钮所在页面仍有效时继续') : path);
        } else if (step.kind === 'blueprint' || step.kind === 'module') {
          const graph = graphs.get(step.graphId);
          if (!graph || (step.kind === 'module' && uiActionModuleProblem(graph))) { limited = true; continue; }
          const entry = step.kind === 'module' ? uiActionModuleEntry(graph)?.entryNodeId : graph.nodes.find(node => node.type === 'event')?.id;
          if (entry && !graph.script) {
            const traced = analyzeGraph(graph.id, entry, { kind: 'call', label, graphId: graph.id, nodeId: entry });
            limited ||= traced.analysis.limited;
            for (const route of traced.routes) for (const subpath of route.paths ?? []) {
              const joined = append(path, ...subpath.steps);
              add(route, { ...joined, asynchronous: subpath.asynchronous || path.asynchronous, repeated: subpath.repeated || path.repeated, limited: joined.limited || subpath.limited });
            }
          }
          next.push(conditional(step.kind === 'module' ? '动作模块正常返回并放行后继续' : '调用正常返回且原页面仍有效时继续'));
        } else next.push(path);
      }
      paths = representativePaths(next);
    }
    return paths;
  };
  const completion = walk(plan.steps, [append({ steps: [] }, trigger)], new Set([plan.id]));
  return { routes: [...routes.values()], limited, mayComplete: completion.length > 0 || limited };
}
