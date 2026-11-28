import { pythonLiteral } from './literals';

export function createMusicTracksRuntime(channels: Iterable<string>) {
  const extra = [...channels].filter(channel => channel.startsWith('vn_music_track_')).sort();
  return `
define vn_bgm_extra_channels = ${pythonLiteral(extra)}

init python:
    for _vn_bgm_channel in vn_bgm_extra_channels:
        renpy.music.register_channel(_vn_bgm_channel, mixer="music", loop=True, stop_on_mute=False, synchro_start=False)

    def vn_bgm_set_volume(volume, delay, channel):
        renpy.audio.audio.get_channel(channel).copy_context()
        renpy.music.set_volume(volume, delay=delay, channel=channel)

    def vn_bgm_reset(stop_main=False):
        if stop_main:
            renpy.music.stop(channel="music", fadeout=0)
        vn_bgm_set_volume(1, 0, "music")
        renpy.music.set_pause(False, channel="music")
        for channel in vn_bgm_extra_channels:
            renpy.music.stop(channel=channel, fadeout=0)
            renpy.music.set_pause(False, channel=channel)
            vn_bgm_set_volume(1, 0, channel)

    def vn_bgm_pause_state():
        return {channel: renpy.music.get_pause(channel=channel) for channel in ["music"] + vn_bgm_extra_channels}

    def vn_bgm_pause(state=True):
        for channel in ["music"] + vn_bgm_extra_channels:
            renpy.music.set_pause(state if isinstance(state, bool) else state[channel], channel=channel)
`;
}
