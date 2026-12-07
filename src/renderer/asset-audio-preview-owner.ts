let owner: HTMLAudioElement | undefined;

export function isAssetAudioPreviewOwner(audio: HTMLAudioElement) { return owner === audio; }
export function releaseAssetAudioPreview(audio: HTMLAudioElement) { if (owner === audio) owner = undefined; }
export function stopAssetAudioPreview() {
  const audio = owner; owner = undefined;
  if (!audio) return;
  audio.pause();
  if (audio.readyState > 0) audio.currentTime = 0;
}
export function ownAssetAudioPreview(audio: HTMLAudioElement) {
  if (owner !== audio) stopAssetAudioPreview();
  owner = audio;
}
