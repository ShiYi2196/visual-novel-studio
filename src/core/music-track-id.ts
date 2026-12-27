// Pure identifier rules shared by the authoring compiler and flow IR (no model dependency).
export const firstMusicTrack = 1;
export const validMusicTrack = (track: unknown): track is number => typeof track === 'number' && Number.isSafeInteger(track) && track >= firstMusicTrack;
