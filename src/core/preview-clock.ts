const frameMilliseconds = 1000 / 60;
const timestampToleranceMs = 0.5;

export function previewFrameSlot(milliseconds: number) {
  return Math.floor((Math.max(0, milliseconds) + timestampToleranceMs) / frameMilliseconds);
}
