export function createPreviewAudioClock(initialElapsed = 0) {
  let elapsed = initialElapsed;
  let startedAt: number | undefined;
  const sample = (time: number) => elapsed + (startedAt === undefined ? 0 : Math.max(0, time - startedAt));
  return {
    sample,
    play(time: number) {
      startedAt ??= time;
    },
    pause(time: number) {
      elapsed = sample(time);
      startedAt = undefined;
    },
  };
}
