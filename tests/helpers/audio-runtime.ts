import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createAudioPlaybackRuntime } from '../../src/runtime/audio-playback-runtime';
import { audioAuditionRuntime } from '../../src/runtime/audio-audition-runtime';

export const dedentAudioRuntime = (source: string) => source.split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');

export function audioPythonFunction(source: string, name: string) {
  const lines = source.split('\n'), start = lines.findIndex(line => line.startsWith('    def ' + name + '('));
  assert.ok(start >= 0, name);
  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || lines[end].startsWith('        '))) end++;
  return dedentAudioRuntime(lines.slice(start, end).join('\n'));
}

export function runAudioRuntime(body: string, extra = '') {
  const script = `
import copy
from contextlib import nullcontext
from types import SimpleNamespace as NS

serial = 0
clock = 0.
initializing = True
def next_serial():
    global serial
    serial += 1
    return serial

class MusicContext(NS):
    def copy(self): return copy.copy(self)

class Channel:
    def __init__(self, name):
        self.name = len(channels) + 17
        self._number = self.name
        self.queue = []
        self.last_changed = None
        self.filename = None
        self.position = 0.
        self.gain = 1.
        self.mixer = None
    def get_context(self):
        execution = renpy.game.context()
        if self.name not in execution.music:
            execution.music[self.name] = MusicContext(last_changed=next_serial(), secondary_volume=1., secondary_volume_time=next_serial(), pan=0., pan_time=None, pause=False, loop=[], last_relative_volume=1.)
        return execution.music[self.name]
    def copy_context(self):
        execution = renpy.game.context()
        current = self.get_context().copy()
        execution.music = {**execution.music, self.name: current}
        return current
    def split_filename(self, filename, loop): return (filename.split('>', 1)[-1] if filename.startswith('<') else filename, 0., -1., 1.)
    def get_pos(self): return self.position

channels = {}
def register(name, mixer=None, **kwargs):
    assert initializing, 'runtime registration forbidden'
    channels[name] = Channel(name)
    channels[name].mixer = mixer
def play(filename, channel='music', loop=False, relative_volume=1., **kwargs):
    native = channels[channel]
    context = native.copy_context()
    context.last_changed = next_serial()
    context.path = filename
    context.last_relative_volume = relative_volume
    context.loop = [filename] if loop else []
    native.filename = filename
    native.last_changed = context.last_changed
    native.position = 0.
    native.queue = []
def queue(filenames, channel='music', loop=False, **kwargs):
    native = channels[channel]
    context = native.copy_context()
    context.pause = False
    context.last_changed = next_serial()
    context.loop = list(filenames) if loop else []
    native.last_changed = context.last_changed
    native.queue = list(filenames)
def stop(channel='music', fadeout=0):
    native = channels[channel]
    context = native.copy_context()
    context.last_changed = next_serial()
    context.loop = []
    native.queue = []
    if not fadeout or context.pause: native.filename = None
    native.last_changed = context.last_changed
def set_pause(value, channel='music'):
    channels[channel].copy_context().pause = value
def set_volume(value, delay=0., channel='music'):
    current = channels[channel].get_context()
    current.secondary_volume, current.secondary_volume_time = value, next_serial()
def pcm_channel(number): return next(channel for channel in channels.values() if channel._number == number)
pcm = NS(playing_name=lambda number: pcm_channel(number).filename, queue_depth=lambda number: int(bool(pcm_channel(number).filename)),
    set_secondary_volume=lambda number, value, delay: setattr(pcm_channel(number), 'gain', value))
root = NS(info=object(), music={})
audio = NS(lock=nullcontext(), pcm_ok=False, renpysound=pcm, get_serial=next_serial, get_channel=lambda name: channels[name])
renpy = NS(audio=NS(audio=audio), music=NS(channel_defined=lambda name: name in channels, register_channel=register, play=play, queue=queue, stop=stop, set_pause=set_pause, set_volume=set_volume,
    get_playing=lambda channel='music': channels[channel].filename, get_pos=lambda channel='music': channels[channel].position, get_loop=lambda channel='music': channels[channel].get_context().loop),
    game=NS(contexts=[root], after_rollback=False, log=NS(current=object())), display=NS(core=NS(get_time=lambda: clock)),
    retain_after_load=lambda: None, loadable=lambda path, **kwargs: path != 'missing.ogg', log=lambda text: None, current_screen=lambda: None)
renpy.game.context = lambda: renpy.game.contexts[-1]
config = NS(periodic_callbacks=[], interact_callbacks=[], after_load_callbacks=[])
vn_audio_retained, vn_audio_active = {}, ()
vn_bgm_extra_channels = ['vn_music_track_2']
for name in ('music','sound','ambient','vn_ui_feedback','vn_music_track_2'): register(name)
${dedentAudioRuntime(createAudioPlaybackRuntime())}
${dedentAudioRuntime(audioAuditionRuntime)}
initializing = False
def advance(seconds):
    global clock
    clock += seconds
    vn_audio_sample()
${extra}
${body}
`;
  const result = spawnSync(path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe'), ['-B', '-'], { input: script, encoding: 'utf8', windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
  assert.equal(result.status, 0, `${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
}
