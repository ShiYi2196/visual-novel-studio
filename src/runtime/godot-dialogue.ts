import { type Project, type StoryLine, type TextPresentationStyle, type UiComponent } from '../core/model';
import { effectiveTextStyle, screenTextPlacement, textRevealPlan, typeSoundTimes } from '../core/text-presentation';
import { normalizeTextMarks } from '../core/text-spans';
import { playerTiming, prepareGodotTextMotion } from './godot-text-motion';
import type { GodotMediaRequest } from './godot-visuals';

type Appearance = Pick<TextPresentationStyle, 'color' | 'sizeScale' | 'bold' | 'italic' | 'fontAssetId'>;
type TextRun = { start: number; end: number } & Appearance;

function textRuns(line: StoryLine, requireMedia: GodotMediaRequest) {
  const runs: TextRun[] = [];
  const { spans } = normalizeTextMarks(line.text, { spans: line.textSpans });
  for (const { start, end, style } of spans) {
    const { color, sizeScale, bold, italic, fontAssetId } = style;
    if (!color && sizeScale === undefined && !bold && !italic && !fontAssetId) continue;
    if (fontAssetId) requireMedia(fontAssetId, 'font');
    runs.push({ start, end, color, sizeScale, bold, italic, fontAssetId });
  }
  return runs;
}

export function prepareGodotDialogue(project: Project, line: StoryLine, sourceSpeed: number,
  theme: { fontAssetId?: string; fontSize: number; textColor: string }, requireMedia: GodotMediaRequest, problem: (message: string) => void,
  dynamicSpeed = false, pageBody?: UiComponent['style'], alternatePages = false) {
  const style = effectiveTextStyle(project, line);
  const place = style.placement === 'screen' ? screenTextPlacement(style) : undefined;
  if (place && (!(place.width > 0) || ![(Math.abs(place.x) + place.width / 2) * project.width, Math.abs(place.y) * project.height,
    place.width * project.width].every(pixels => Number.isFinite(pixels) && pixels <= 2 ** 23))) {
    problem('画面文字位置或宽度超出可用范围，请在文字演出的「位置」中调整。');
  }
  const runs = textRuns(line, requireMedia);
  if (style.fontAssetId && style.fontAssetId !== theme.fontAssetId) requireMedia(style.fontAssetId, 'font');
  const plan = textRevealPlan(style, line.text, sourceSpeed, { spans: line.textSpans, pauses: line.textPauses });
  const timing = dynamicSpeed && plan.followsPlayer && !line.silent ? playerTiming(line, style, plan, problem) : undefined;
  const textMotion = prepareGodotTextMotion(style, line, plan, problem);
  const times = typeSoundTimes(style, line.text, plan);
  const typeSound = style.typeSoundId && times.length ? { assetId: style.typeSoundId, volume: style.typeSoundVolume ?? 1, times } : undefined;
  if (typeSound) requireMedia(typeSound.assetId, 'audio');
  else if (timing?.sound) requireMedia(timing.sound.assetId, 'audio');
  const body = place ? undefined : pageBody;
  const fontSize = Math.round((body?.fontSize ?? theme.fontSize) * (style.sizeScale ?? 1));
  if (!Number.isFinite(fontSize) || runs.some(run => !Number.isFinite(fontSize * (run.sizeScale ?? 1)))) problem('文字大小超出可用范围，请检查整句和选中文字的大小。');
  if (!Number.isFinite(plan.seconds) || plan.times.some(time => !Number.isFinite(time))) problem('文字演出时长超出可用范围，请检查显示速度和停顿。');
  return { duration: plan.seconds, revealTimes: plan.times, textPauses: line.textPauses, textColor: style.color ?? body?.textColor ?? theme.textColor,
    fontSize, fontAssetId: style.fontAssetId ?? body?.fontAssetId, bold: style.bold, italic: style.italic, align: style.align ?? (place ? 'center' : body?.align),
    textEffects: style.textEffects,
    ...(alternatePages && !place && !line.silent && { authoredText: { sizeScale: style.sizeScale ?? 1, textColor: style.color, fontAssetId: style.fontAssetId, align: style.align } }),
    ...(place ? { place } : {}), ...(textMotion ? { textMotion } : {}), ...(timing ? { playerTiming: timing } : {}),
    ...(runs.length ? { textRuns: runs } : {}), ...(typeSound ? { typeSound } : {}) };
}
