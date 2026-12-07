import test from 'node:test';
import { createProject } from '../src/core/model';
import { compileProject } from '../src/runtime/compiler';
import { createUiAudioSourceRuntime } from '../src/runtime/ui-audio-source-runtime';
import { musicRoomAudioRuntime } from '../src/runtime/music-room-audio-runtime';
import { audioPythonFunction, dedentAudioRuntime, runAudioRuntime } from './helpers/audio-runtime';

test('通道仅在初始化登记，同组音源独立且过期操作不影响后来播放', () => {
  runAudioRuntime(`
assert len([name for name in channels if name.startswith('vn_source_')]) == 128
first = vn_audio_play('vn_source_music_0', 'first.ogg', owner=('page',1))
second = vn_audio_play('vn_source_music_1', 'second.ogg', owner=('page',2))
replacement = vn_audio_play('vn_source_music_0', 'second.ogg', owner=('page',3))
assert not vn_audio_stop('vn_source_music_0', claim=first)
assert not vn_audio_pause('vn_source_music_0', True, first)
assert vn_audio_owns('vn_source_music_0', replacement)
assert vn_audio_owns('vn_source_music_1', second)
assert channels['vn_source_ambient_0'].mixer == 'ambient'
before = vn_audio_context('vn_source_music_0')
try: vn_audio_play('vn_source_music_0', 'missing.ogg')
except Exception: pass
else: raise AssertionError('missing audio accepted')
assert vn_audio_context('vn_source_music_0') is before
`);
});

test('同请求继续、改配置重播、短音结束重播；同素材重播使用不同播放名', () => {
  runAudioRuntime(`
claim = vn_audio_play('music','tone.ogg',owner='game')
assert vn_audio_play('music','tone.ogg',owner='game') == claim
vn_audio_checked_files.add('tone.ogg')
audio.pcm_ok = True
changed = vn_audio_play('music','tone.ogg',volume=.5,owner='game')
assert changed != claim and channels['music'].filename != 'tone.ogg'
audio.pcm_ok = True
vn_audio_sample()
channels['music'].filename = None
advance(.4)
assert vn_audio_state(vn_audio_context('music'))['ended']
audio.pcm_ok = False
replayed = vn_audio_play('music','tone.ogg',volume=.5,owner='game')
assert replayed != changed
`);
});

test('暂停后停止是终态，冷读档同步不会复活；主轨和额外轨记录恢复', () => {
  runAudioRuntime(`
claim = vn_audio_play('music','tone.ogg',loop=True,owner='game')
vn_audio_pause('music',True,claim)
vn_audio_stop('music',3,claim)
assert vn_audio_state(vn_audio_context('music'))['ended']
vn_audio_play('vn_music_track_2','other.ogg',loop=True,position=2.,owner=('story','vn_music_track_2'))
saved = copy.deepcopy(dict(info=root.info,retained=vn_audio_retained,active=vn_audio_active))
root.info, root.music = saved['info'], {}
vn_audio_retained, vn_audio_active = saved['retained'], saved['active']
vn_audio_after_load(); vn_audio_sync()
assert vn_audio_state(vn_audio_context('music'))['ended']
assert channels['music'].filename is None
assert vn_audio_state(vn_audio_context('vn_music_track_2'))['position'] == 2.
assert 'from 2.0' in channels['vn_music_track_2'].filename
assert channels['vn_music_track_2'].queue == ['other.ogg']
`);
});

test('源包络与轨道渐变分别计时，换曲等待期间不提前耗尽淡入', () => {
  runAudioRuntime(`
vn_audio_play('music','tone.ogg',fadein=10.,owner='game')
audio.pcm_ok = True
vn_audio_sample(); advance(2.)
state = vn_audio_state(vn_audio_context('music'))
assert state['elapsed'] == 2.
assert channels['music'].gain == 1.
vn_audio_set_volume('music',.2,4.)
advance(1.)
assert abs(channels['music'].gain - .8) < .00001
audio.pcm_ok = False
vn_audio_play('music','other.ogg',fadein=2.,fadeout=2.,owner='game')
native = channels['music']; native.filename = 'tone.ogg'
audio.pcm_ok = True
vn_audio_sample(); advance(1.5)
assert vn_audio_state(vn_audio_context('music'))['elapsed'] == 0.
native.filename = 'other.ogg'
vn_audio_sample(); advance(.25)
assert vn_audio_state(vn_audio_context('music'))['elapsed'] == .25
`);
});

test('音量写入复制子上下文；暂停ABA与父层独立轨道修改按各自修订保护', () => {
  const story = compileProject(createProject('音频字段归属')).files['game/story.rpy'];
  runAudioRuntime(`
${audioPythonFunction(story, 'vn_ui_blueprint_audio_restore')}
vn_audio_play('music','tone.ogg',owner='game')
original = vn_audio_context('music')
before = (original.last_changed, original.secondary_volume_time, getattr(original,'vn_audio_pause_revision',None), original.pan_time)
child = NS(info=object(), music=dict(root.music)); renpy.game.contexts.append(child)
vn_audio_set_volume('music',.3,2.)
vn_audio_pause('music',True)
source = vn_audio_context('music')
assert original.secondary_volume == 1. and source is not original
renpy.game.contexts.pop()
vn_audio_pause('music',True); vn_audio_pause('music',False)
revision = vn_audio_context('music').vn_audio_pause_revision
vn_ui_blueprint_audio_restore([(root,{channels['music'].name:before})],{channels['music'].name:source})
restored = vn_audio_context('music')
assert restored.secondary_volume == .3 and restored.vn_audio_track_fade['to'] == .3
assert restored.pause is False and restored.vn_audio_pause_revision == revision
assert vn_audio_retained['music']['context'] is restored
`);
});

test('试听只归还仍持有的播放与暂停字段，外部换曲不被覆盖', () => {
  runAudioRuntime(`
vn_audio_play('music','base.ogg',owner='game',loop=True,position=4.)
audition = vn_audio_audition('music','preview.ogg','list')
vn_audio_pause('music',True); vn_audio_pause('music',False); vn_audio_pause('music',True)
revision = vn_audio_context('music').vn_audio_pause_revision
vn_audio_set_volume('music',.27)
assert vn_audio_end_audition(audition)
current = vn_audio_context('music')
assert current.pause and current.vn_audio_pause_revision == revision and current.secondary_volume == .27
assert vn_audio_state(current)['path'] == 'base.ogg' and vn_audio_state(current)['position'] == 4.
second = vn_audio_audition('music','preview.ogg','list')
takeover = vn_audio_play('music','script.ogg',owner='story')
assert not vn_audio_end_audition(second)
assert vn_audio_owns('music',takeover)
`);
});

test('无动态属性的音源按目标实例持有；停止不租通道，关页结束后回收', () => {
  const project = createProject();
  project.ui.customPages.push({ id: 'audio_page', name: '音频', modal: false, components: [
    { id: 'source', page: 'custom', kind: 'panel', objectId: 'owner', text: '', x: 0, y: 0, width: 1, height: 1, audioSource: { version: 1, mixer: 'sound', loop: true, autoplay: false, volume: 1, fadeIn: 0, fadeOut: 1 } },
  ] });
  runAudioRuntime(`
for token in range(40):
    task = dict(page='audio_page',pageToken=token,componentLease='caller')
    alive.add(token)
    vn_audio_source_control('source','stop',task=task)
    assert not vn_audio_source_channels
    vn_audio_source_control('source','pause',True,task=task)
    assert not vn_audio_source_channels
    vn_audio_source_control('source','play',False,task=task)
    key = ('page','audio_page',token,'source')
    assert 'componentLease' not in vn_audio_source_requests[key]['task']
    vn_audio_source_control('source','stop',task=task)
    alive.remove(token)
    vn_audio_source_prune()
    assert len(vn_audio_source_channels) == 1
    vn_audio_sample()
    advance(1.1)
    vn_audio_source_prune()
    assert not vn_audio_source_channels and not vn_audio_source_requests
`, `
vn_audio_source_requests, vn_audio_source_channels, vn_audio_source_autoplayed = {}, {}, {}
vn_ui_interface_records = {}
alive = set()
vn_bp_task_alive = lambda task: task is None or task.get('pageToken') in alive
vn_ui_component_task_alive = lambda task,*args: vn_bp_task_alive(task)
vn_ui_component_active = lambda component,get=None: True
vn_ui_control_owner_get = lambda key: None
vn_ui_interface_key = lambda task: ('page', task['page'], task['pageToken'])
vn_bp_page_event_task = lambda page,task: {key:value for key,value in task.items() if key != 'componentLease'}
vn_ui_component_bind_task = lambda task,component: dict(task,target=component)
vn_ui_get = lambda component,field: {'audioAsset':'sound','audioLoop':True,'audioVolume':1.,'audioFadeIn':0.,'audioFadeOut':1.}[field]
vn_bp_asset = lambda asset,kind: asset+'.ogg'
${dedentAudioRuntime(createUiAudioSourceRuntime(project))}
`);
});

test('音乐室暂停动作捕获页面和播放身份；旧动作不能暂停新播放', () => {
  runAudioRuntime(`
task = dict(page='room',token=1)
alive.add(1)
room = NS(channel='music')
claim = vn_audio_play('music','first.ogg',owner=('room',1))
vn_audio_context('music').vn_music_room_owner = dict(task=task,claim=claim)
action = VnMusicRoomPause(room,task)
assert action.get_sensitive()
action()
assert vn_audio_context('music').pause
replacement = vn_audio_play('music','second.ogg',owner=('room',2))
action()
assert not vn_audio_context('music').pause and vn_audio_owns('music',replacement)
alive.clear()
assert not action.get_sensitive()
`, `
class MusicRoom: pass
class Action: pass
alive = set()
vn_bp_task_alive = lambda task: task['token'] in alive
vn_ui_component_task_alive = vn_bp_task_alive
vn_ui_interface_key = lambda task: (task['page'],task['token'])
renpy.restart_interaction = lambda: None
${dedentAudioRuntime(musicRoomAudioRuntime)}
`);
});

test('演出音频重建后的新claim同步时钟缓存，不把读档当作下一次重播', () => {
  runAudioRuntime(`
claim = vn_audio_play('music','clip.ogg',owner=('clip','music'))
current = dict(elapsed=2.,claim=claim)
vn_audio_clips = {'music':current}
vn_audio_clip_tick.samples = {'music':(current,2.)}
next_claim = vn_audio_play('music','clip.ogg',owner=('clip','music'),restart=True,position=2.)
vn_audio_rebased('music',claim['serial'],next_claim)
assert vn_audio_clips['music']['claim'] == next_claim
assert vn_audio_clip_tick.samples['music'][0] is vn_audio_clips['music']
assert vn_audio_clip_tick.samples['music'][1] == 2.
`, `
def vn_audio_clip_tick(): pass
`);
});

test('空轨音量渐变独立推进，读档重建试听持有的背景轨serial', () => {
  runAudioRuntime(`
vn_audio_set_volume('music',.2,2.)
advance(3.)
assert abs(vn_audio_track_gain(vn_audio_context('music'))-.2) < .00001
vn_audio_play('music','first.ogg',owner='game',loop=True)
held = vn_audio_hold_music()
claim = vn_audio_play('vn_musicroom','second.ogg',owner='room',loop=True)
vn_audio_context('vn_musicroom').vn_music_room_owner = dict(task={},claim=claim,hold=held)
old_serial = vn_audio_context('music').last_changed
next_claim = vn_audio_play('music','first.ogg',owner='game',restart=True,loop=True)
vn_audio_rebased('music',old_serial,next_claim)
assert vn_audio_context('vn_musicroom').vn_music_room_owner['hold'][0]['serial'] == next_claim['serial']
`, `
initializing = True
vn_audio_register('vn_musicroom','music')
initializing = False
`);
});

test('读档和试听归还保留完整请求，重新播放同配置不重播；重排队列保留暂停修订', () => {
  runAudioRuntime(`
vn_audio_play('music','base.ogg',owner='game',loop=True,fadein=2.,fadeout=.7,position=4.)
audition = vn_audio_audition('music','preview.ogg','list')
assert vn_audio_end_audition(audition)
restored = vn_audio_context('music').last_changed
assert vn_audio_play('music','base.ogg',owner='game',loop=True,fadein=2.,fadeout=.7)['serial'] == restored
saved = copy.deepcopy(dict(info=root.info,retained=vn_audio_retained,active=vn_audio_active))
root.info, root.music = saved['info'], {}
vn_audio_retained, vn_audio_active = saved['retained'], saved['active']
vn_audio_after_load(); vn_audio_sync()
restored = vn_audio_context('music').last_changed
assert vn_audio_play('music','base.ogg',owner='game',loop=True,fadein=2.,fadeout=.7)['serial'] == restored
assert vn_audio_state(vn_audio_context('music'))['position'] == 4.
vn_audio_pause('music',True)
revision = vn_audio_context('music').vn_audio_pause_revision
vn_audio_queue('music',['other.ogg','base.ogg'],False)
assert vn_audio_context('music').pause and vn_audio_context('music').vn_audio_pause_revision == revision
assert vn_audio_retained['music']['context'].pause
`);
});
