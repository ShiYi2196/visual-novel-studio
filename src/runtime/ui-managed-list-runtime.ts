import { effectiveUiComponents, type Project } from '../core/model';
import { managedListIndex } from '../core/ui-managed-list';
import { pythonBlockLiteral } from './literals';

export function createManagedListRuntime(project: Project) {
  const components = [...effectiveUiComponents(project.ui), ...project.ui.customPages.flatMap(page => page.components)];
  const { parts, specs } = managedListIndex(project, components);
  if (!specs.size) return '';
  const data = Object.fromEntries([...specs].map(([id, spec]) => [id, { enabled: spec.enabled, kind: spec.list.kind, mode: spec.list.mode, size: spec.list.columns * spec.list.rows, locked: spec.list.lockedAssetId,
    loop: spec.list.musicPlayback === 'loop', items: spec.list.items.map(item => ({ id: item.id, label: spec.labels[item.id], own: !!item.row, character: item.characterId, missing: spec.missingCharacters.has(item.id),
      sound: item.sampleAssetId ?? item.assetId, variants: item.variants ?? [], thumb: item.thumbnailAssetId, unlocked: !!item.unlocked })) }]));
  return `default vn_managed_list_audio = {}

init python:
    vn_managed_list_specs = ${pythonBlockLiteral(data, 1)}
    vn_managed_list_parts = ${pythonBlockLiteral(Object.fromEntries(parts), 1)}
    vn_managed_list_paths = ${pythonBlockLiteral(Object.fromEntries(project.assets.map(asset => [asset.id, asset.path.replaceAll('\\', '/')])), 1)}
    for _vn_list_id, _vn_list_spec in vn_managed_list_specs.items():
        _vn_list_spec['positions'] = {item['id']: index for index, item in enumerate(_vn_list_spec['items'])}
        _vn_list_spec['variants'] = frozenset(asset for item in _vn_list_spec['items'] for asset in item['variants'])
    vn_audio_register('vn_list_voice', 'voice')

    def vn_managed_list_key(page, session=None):
        if session and session.get('token') is not None:
            return ('native' if session.get('confirmation') or session.get('systemRole') else 'page', page, session['token'])
        return vn_ui_controller_page_key(page)

    def vn_managed_list_variants(item):
        return [asset for asset in item['variants'] if item['unlocked'] or asset in (persistent.vn_unlocks or ())]

    def vn_managed_list_show(identity, key):
        part = vn_managed_list_parts[identity]
        owner, role = part['owner'], part['role']
        spec = vn_managed_list_specs[owner]
        record = vn_ui_interface_records.get(key) or {}
        state = (record.get('managedLists') or {}).get(owner, {})
        items, size = spec['items'], spec['size']
        pages = max(1, (len(items) + size - 1) // size)
        page = max(0, min(state.get('page', 0), pages - 1))
        first = page * size if spec['mode'] == 'pages' else 0
        out = dict(visible=spec['enabled'] and role != 'template', enabled=True, selected=None, item=None, text=None, image=None, zoom=False)
        if not out['visible']: return out
        playback = vn_managed_list_audio.get('vn_list_voice' if spec['kind'] == 'voice' else 'music') if spec['kind'] != 'gallery' and role in ('activate','stop') else None
        owns = playback and (playback['key'], playback['owner']) == (key, owner)
        if role in ('previousPage', 'nextPage', 'pageLabel'):
            out.update(visible=not state.get('detail') and spec['mode'] == 'pages' and pages > 1, enabled=page > 0 if role == 'previousPage' else page + 1 < pages if role == 'nextPage' else True, text=('%d / %d' % (page + 1, pages)) if role == 'pageLabel' else None)
        elif role in ('viewport', 'stop'):
            out['visible'] = not state.get('detail')
            if role == 'stop': out['enabled'] = bool(owns)
        elif part.get('row'):
            index = spec['positions'].get(part['item'], -1) if part.get('item') else first + part['cell']
            item = items[index] if index >= 0 and index < len(items) else None
            if state.get('detail') or not item or spec['mode'] == 'pages' and not first <= index < first + size or not part.get('item') and item['own']:
                out['visible'] = False
                return out
            out['item'] = item['id']
            variants = vn_managed_list_variants(item)
            unlocked = bool(variants) if spec['kind'] == 'gallery' else not item.get('missing') if spec['kind'] == 'voice' else bool(item.get('sound')) and (item['unlocked'] or item['sound'] in (persistent.vn_unlocks or ()) or renpy.seen_audio(vn_managed_list_paths.get(item['sound'], '')))
            if role == 'label': out['text'] = item['label']
            if role == 'activate': out['enabled'] = unlocked and (spec['kind'] != 'voice' or bool(item.get('sound')))
            if role == 'activate' and spec['kind'] != 'gallery': out['selected'] = bool(owns and playback.get('item') == item['id'])
            if role == 'slider': out['enabled'] = unlocked
            if role == 'image':
                thumb = item.get('thumb')
                out['image'] = (thumb if thumb and (thumb not in spec['variants'] or thumb in variants or thumb in (persistent.vn_unlocks or ())) else variants[0]) if unlocked else spec.get('locked')
        else:
            index = spec['positions'].get(state.get('detail'), -1)
            variants = vn_managed_list_variants(items[index]) if index >= 0 else []
            out['visible'] = bool(variants)
            if role in ('previousImage', 'nextImage'): out['enabled'] = len(variants) > 1
            if role == 'viewerImage' and variants: out.update(image=state.get('variant') if state.get('variant') in variants else variants[0], zoom=state.get('zoom', False))
        return out

    def vn_managed_list_skin(skin, presented):
        return dict(skin, imageIds=dict(idle=presented.get('image') or ''), fit='cover' if presented.get('zoom') else skin.get('fit', 'contain'))

    def vn_managed_list_stop(channel, identity=None):
        active = vn_managed_list_audio.get(channel)
        if not active or (identity is not None and (active['key'], active['owner']) != identity): return
        vn_managed_list_audio.pop(channel, None)
        if channel == 'music':
            vn_audio_end_audition(active['audition'])
        else: vn_audio_stop(channel, claim=active['claim'])

    def vn_managed_list_voice_volume(tag, gain):
        active = vn_managed_list_audio.get('vn_list_voice')
        if active and active['tag'] == tag and active['serial'] == renpy.audio.audio.get_channel('vn_list_voice').get_context().last_changed:
            vn_audio_set_volume('vn_list_voice', gain)

    def vn_managed_list_audio_rebased(channel, previous, claim):
        active = vn_managed_list_audio.get(channel)
        if not active: return
        if active['serial'] == previous:
            active.update(serial=claim['serial'], claim=claim)
            if active.get('audition'): active['audition']['claim'] = claim
        before = (active.get('audition') or {}).get('before')
        if before and before['serial'] == previous: before['serial'] = claim['serial']

    def vn_managed_list_active(key, host):
        record = vn_ui_interface_records.get(key)
        return bool(record and not record.get('closing') and not record.get('closeRequest') and vn_ui_interface_key(record['task']) == key and vn_bp_task_alive(record['task']) and vn_ui_component_active(host, vn_ui_control_owner_get(key)))

    def vn_managed_list_prune():
        for channel, active in list(vn_managed_list_audio.items()):
            if renpy.audio.audio.get_channel(channel).get_context().last_changed != active['serial']:
                vn_managed_list_audio.pop(channel, None)
            elif not vn_managed_list_active(active['key'], active['owner']) or not vn_ui_component_task_alive(active.get('task'), vn_ui_control_owner_get(active['key'])): vn_managed_list_stop(channel)
            elif renpy.music.get_playing(channel=channel) is not None: active['started'] = True
            elif active.get('started'): vn_managed_list_stop(channel)

    config.interact_callbacks.append(vn_managed_list_prune)

    class VnManagedListAction(Action):
        def __init__(self, identity, key, next_action=None):
            self.identity, self.key, self.next_action = identity, key, next_action
            self.item = vn_managed_list_show(identity, key)['item']
            record = vn_ui_interface_records.get(key)
            self.task = vn_ui_component_bind_task(record['task'], identity, vn_managed_list_parts[identity]['owner']) if record else None

        def get_sensitive(self):
            record = vn_ui_interface_records.get(self.key)
            if not record or self.task is None or record.get('closing') or not vn_bp_task_alive(self.task) or not vn_ui_component_task_alive(self.task, vn_ui_control_owner_get(self.key)): return False
            part = vn_managed_list_parts[self.identity]
            data = vn_managed_list_show(self.identity, self.key)
            return bool(vn_managed_list_active(self.key, part['owner']) and data['enabled'] and data['visible'] and self.item == data['item'] and vn_ui_component_available(self.identity, get=vn_ui_control_owner_get(self.key)))

        def get_selected(self):
            return vn_managed_list_show(self.identity, self.key)['selected']

        def __call__(self):
            if not self.get_sensitive(): return
            part = vn_managed_list_parts[self.identity]
            owner, role = part['owner'], part['role']
            record, spec = vn_ui_interface_records[self.key], vn_managed_list_specs[owner]
            state = record.setdefault('managedLists', {}).setdefault(owner, {})
            if role in ('nextPage', 'previousPage'): state['page'] = state.get('page', 0) + (1 if role == 'nextPage' else -1)
            elif role == 'activate':
                item = spec['items'][spec['positions'][self.item]]
                if spec['kind'] == 'gallery':
                    state.update(detail=item['id'], variant=vn_managed_list_variants(item)[0], zoom=False)
                else:
                    channel = 'vn_list_voice' if spec['kind'] == 'voice' else 'music'
                    path = vn_managed_list_paths.get(item.get('sound'))
                    if not path: return
                    active = dict(key=self.key, owner=owner, item=self.item, path=path, started=False, task=self.task)
                    if channel == 'music':
                        old = vn_managed_list_audio.get(channel)
                        audition = vn_audio_audition(channel, path, self.key + (owner, self.item), spec['loop'], old.get('audition') if old else None)
                        active.update(audition=audition, serial=audition['claim']['serial'], claim=audition['claim'])
                    else:
                        vn_managed_list_stop(channel)
                        vn_audio_set_volume(channel, vn_preference_get('characterVolume', item.get('character')))
                        claim = vn_audio_play(channel, path, owner=self.key + (owner, self.item), restart=True)
                        active.update(serial=claim['serial'], claim=claim, tag=vn_preference_tag(item.get('character')))
                    vn_managed_list_audio[channel] = active
            elif role == 'stop': vn_managed_list_stop('vn_list_voice' if spec['kind'] == 'voice' else 'music', (self.key, owner))
            elif role == 'close': state.update(detail=None, variant=None, zoom=False)
            elif role == 'zoom': state['zoom'] = not state.get('zoom', False)
            elif role in ('nextImage', 'previousImage'):
                variants = vn_managed_list_variants(spec['items'][spec['positions'][state['detail']]])
                index = variants.index(state['variant']) if state.get('variant') in variants else 0
                state.update(variant=variants[(index + (1 if role == 'nextImage' else -1)) % len(variants)], zoom=False)
            if self.next_action is not None: renpy.run(self.next_action)
            renpy.restart_interaction()
`;
}
