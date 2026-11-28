const minimumTickSpacing = 60;
const overscanTicks = 2;
const clockSteps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400];

function decimalStep(minimumStep: number) {
  const magnitude = Math.floor(Math.log10(minimumStep));
  const base = 10 ** magnitude;
  const factor = [1, 2, 5, 10].find(candidate => candidate * base >= minimumStep) ?? 10;
  return factor * base;
}

export function timelineRulerScale(zoom: number) {
  const step = decimalStep(minimumTickSpacing / zoom);
  return { step, spacing: step * zoom, decimals: Math.max(0, -Math.floor(Math.log10(step))) };
}

export type TimelineRulerScale = ReturnType<typeof timelineRulerScale>;

export function timelineRulerLabelScale(scale: TimelineRulerScale) {
  const zoom = scale.spacing / scale.step, fractional = decimalStep(100 / zoom);
  const minimumStep = 160 / zoom;
  const step = fractional < 1 ? fractional : clockSteps.find(value => value >= minimumStep) ?? decimalStep(minimumStep / 86400) * 86400;
  const spacing = step * zoom;
  return { step, spacing, decimals: Math.max(0, -Math.floor(Math.log10(step))), minorSpacing: spacing / (spacing >= 220 ? 10 : 5) };
}

export function timelineRulerTickRange(scrollLeft: number, viewportWidth: number, labelWidth: number, end: number, scale: TimelineRulerScale) {
  const timeWidth = viewportWidth - labelWidth;
  if (timeWidth <= 0) return { first: 0, last: -1 };
  const left = Math.max(0, scrollLeft);
  const endTick = Math.floor((end + end * Number.EPSILON) / scale.step);
  return {
    first: Math.max(0, Math.ceil(left / scale.spacing) - overscanTicks),
    last: Math.min(endTick, Math.floor((left + timeWidth) / scale.spacing) + overscanTicks),
  };
}

export function timelineRulerTickLabel(index: number, scale: TimelineRulerScale) {
  const unitsPerSecond = 10 ** scale.decimals, units = index * Math.round(scale.step * unitsPerSecond);
  const seconds = Math.floor(units / unitsPerSecond), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  const remainder = units % unitsPerSecond;
  const pad = (value: number) => String(value).padStart(2, '0');
  return (hours ? pad(hours) + ':' : '') + pad(minutes % 60) + ':' + pad(seconds % 60) + (remainder ? '.' + String(remainder).padStart(scale.decimals, '0').replace(/0+$/, '') : '');
}
