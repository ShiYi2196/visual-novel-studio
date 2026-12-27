import { lineCueGroup, linePerformanceProblems, orderedLineCues } from '../core/line-performance';
import { linePerformanceSchema, type LinePerformance, type Project, type StageAction } from '../core/model';
import { expandStageActions } from '../core/stage-action-expansion';
import { maxScheduledStageCues as maxCues } from '../core/stage-playback';
import { isTimedLineVideo, type GodotLineTimingStep } from './godot-line-timing';

export function godotLineTimeline(project: Project, problem: (message: string) => void) {
  let count = 0;
  const markers = new Set<string>();
  function prepare<Step extends { kind: string }>(source: LinePerformance, compile: (action: StageAction, at: number) => Step | undefined) {
    const parsed = linePerformanceSchema.safeParse(source);
    if (!parsed.success) {
      problem(`本句演出「${source.name}」的轨道、时刻或指令无效：${parsed.error.issues[0].message}`);
      return;
    }
    const sheet = parsed.data;
    const issues = linePerformanceProblems(project, sheet);
    if (issues.length) { issues.forEach(problem); return; }
    const scheduled: { at: number; action: Step; timing: GodotLineTimingStep }[] = [];
    const groups: { at: number; steps: GodotLineTimingStep[] }[] = [];
    let needsVideoTiming = false;
    let hold = 0;
    for (const cue of orderedLineCues(sheet)) {
      const expanded = expandStageActions(project, [cue.action], 'Godot');
      if (expanded.problems.length) { expanded.problems.forEach(problem); return; }
      const steps: GodotLineTimingStep[] = [];
      groups.push({ at: cue.at, steps });
      const group = lineCueGroup(project, cue, sheet.waitForEnd, expanded.actions);
      if (!Number.isFinite(group.end)) { problem(`本句演出「${sheet.name}」的时间超出可用范围。`); return; }
      hold = Math.max(hold, group.hold);
      for (const { action, at, duration, wait } of group.steps) {
        if (++count > maxCues) {
          if (count === maxCues + 1) problem(`同一句的触发点展开后超过 ${maxCues} 条，请拆分演出。`);
          return;
        }
        if (action.kind === 'linePerformance') {
          problem(`「${sheet.name}」${cue.at} 秒处不能嵌套本句演出，请移到本句主指令。`);
          return;
        }
        if (action.kind === 'lineText' || action.kind === 'lineVoice') {
          if (markers.has(action.kind)) { problem(`本句${action.kind === 'lineText' ? '台词' : '配音'}不能重复触发。`); return; }
          markers.add(action.kind);
        }
        const step = compile(action, at);
        if (step) {
          const timing = { index: 0, duration, wait };
          steps.push(timing);
          scheduled.push({ at, action: step.kind === 'blueprint' ? { ...step, holdLine: sheet.waitForEnd } : step, timing });
          if (isTimedLineVideo(step)) needsVideoTiming = true;
        }
      }
    }
    scheduled.sort((left, right) => left.at - right.at);
    const cues = scheduled.map(({ at, action, timing }, index) => {
      timing.index = index;
      return { at, action };
    });
    return { kind: sheet.kind, id: sheet.id, cues, hold,
      ...(needsVideoTiming ? { timingPlan: { waitForEnd: sheet.waitForEnd, groups } } : {}) };
  }
  return { prepare };
}
