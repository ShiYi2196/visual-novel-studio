import type { StoryLine, TextMotion, TextPresentationStyle } from '../core/model';
import { sameProjectValue } from '../core/project-history';
import { orderPosition, type FullTextAnimation } from '../core/text-animation';
import { textExitPlan, textExitStart, textLoopSettings, textRevealPlan, textRevealPositions, textTypeSoundCues, waveLength, type TextRevealPlan } from '../core/text-presentation';
import { textCharacterMarks } from '../core/text-spans';

type MotionRun = {
  start: number; end: number; entrance?: FullTextAnimation; seconds: number; loop?: ReturnType<typeof textLoopSettings>;
};

export function playerTiming(line: StoryLine, style: TextPresentationStyle, plan: TextRevealPlan, problem: (message: string) => void) {
  const marks = { spans: line.textSpans, pauses: line.textPauses };
  const { characters, trailing } = textCharacterMarks(line.text, marks);
  const base = plan.cps ? plan : textRevealPlan(style, line.text, 1, marks);
  const positions = textRevealPositions(characters);
  const weighted = positions.some((position, index) => position.weight !== index + 1);
  const pauses = positions.some(position => position.pause);
  const random = base.animations.some(animation => animation?.order === 'random');
  const motion = !plan.cps && base.animations.some(Boolean) ? prepareGodotTextMotion(style, line, base, problem) : undefined;
  return { speed: plan.cps, trailing, sound: textTypeSoundCues(style, line.text), motion,
    weights: weighted ? positions.map(position => position.weight) : undefined,
    pauses: pauses ? positions.map(position => position.pause) : undefined,
    random: random ? characters.map(character => orderPosition('random', 0, character.glyphIndex)) : undefined };
}

function safeTransform(animation: FullTextAnimation) {
  return [animation.x, animation.y, animation.rotation].every(value => Number.isFinite(value) && Math.abs(value) <= 2 ** 23)
    && Math.abs(animation.scale) <= 4096;
}

export function prepareGodotTextMotion(style: TextPresentationStyle, line: StoryLine, plan: TextRevealPlan, problem: (message: string) => void) {
  if (!plan.count || line.silent) return;
  const leaving = textExitPlan(style, line.text);
  const lineLoop = textLoopSettings(style);
  const entrance = plan.animations.some(Boolean);
  if (!entrance && !lineLoop && !leaving && !line.textSpans?.some(span => span.style.loop && span.style.loop !== 'none')) return;
  const runs: MotionRun[] = [];
  const { characters } = textCharacterMarks(line.text, { spans: line.textSpans });
  let invalid = false, hasLoop = false;
  for (const [index, character] of characters.entries()) {
    const local = character.style;
    const loop = local?.loop !== undefined ? textLoopSettings(local) : lineLoop;
    const animation = plan.animations[index], seconds = plan.entranceTimes[index];
    if (!animation && !loop?.strength) continue;
    if (loop && loop.strength > 0) hasLoop = true;
    const previous = runs.at(-1);
    if (previous && previous.end === index && previous.seconds === seconds && sameProjectValue(previous.loop, loop)
      && sameProjectValue(previous.entrance, animation)) {
      previous.end++;
      continue;
    }
    if (animation && !safeTransform(animation) || loop && (!(loop.strength <= 2 ** 23) || !(loop.speed <= 2 ** 23))) invalid = true;
    runs.push({ start: index, end: index + 1, entrance: animation, seconds, loop });
  }
  if (!runs.length && !leaving) return;
  const exit = leaving && { animation: leaving.animation, total: leaving.total, seconds: leaving.time,
    starts: leaving.glyphIndexes.map((_, index) => textExitStart(leaving, index)) };
  if (invalid || exit && (!safeTransform(exit.animation) || !Number.isFinite(exit.total) || !exit.starts.every(Number.isFinite))) {
    problem('文字动画超出可用范围，请检查位移、缩放、旋转、频率和时长。');
  }
  return { runs, ...(entrance && { starts: plan.starts }), ...(hasLoop && { waveLength }), ...(exit && { exit }) };
}

function stageTextPlan(text: string, style: TextMotion) {
  const line = { id: '', text, actions: [] };
  const problem = (message: string): never => { throw new Error(message); };
  const plan = textRevealPlan(style, text, 1);
  if (!plan.count) return;
  if (!Number.isFinite(plan.seconds) || !plan.starts.every(Number.isFinite)) problem('舞台文字演出时长超出可用范围，请检查显示速度和时长。');
  const motion = prepareGodotTextMotion(style, line, plan, problem);
  if (!motion && !plan.seconds) return;
  const timing = plan.followsPlayer ? playerTiming(line, style, plan, problem) : undefined;
  return { text, duration: plan.seconds, revealTimes: plan.times, playerTiming: timing,
    textMotion: { ...motion, runs: motion?.runs ?? [], starts: plan.seconds ? plan.starts : undefined } };
}

export function stageTextLibrary() {
  const ids = new Map<string, string | undefined>();
  const plans = new Map<string, NonNullable<ReturnType<typeof stageTextPlan>>>();
  function add(text: string, style: TextMotion) {
    const key = JSON.stringify([text, style]);
    if (ids.has(key)) return ids.get(key);
    const plan = stageTextPlan(text, style);
    const id = plan ? 'text_' + plans.size : undefined;
    if (plan && id) plans.set(id, plan);
    ids.set(key, id);
    return id;
  }
  return { add, plans };
}
