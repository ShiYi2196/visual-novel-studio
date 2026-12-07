export const musicRoomAudioRuntime = `
    class VnMusicRoom(MusicRoom):
        def play(self, filename=None, offset=0, queue=False, task=None):
            task = task or vn_audio_ui_task()
            if task is None or not vn_bp_task_alive(task): return
            playlist = self.unlocked_playlist(filename)
            if not playlist: return
            current = vn_audio_state(vn_audio_context(self.channel))
            filename = filename or (current or {}).get("path")
            index = (playlist.index(filename) if filename in playlist else 0) + offset
            index %= len(playlist)
            ordered = [playlist[index]] if self.single_track else playlist[index:] + (playlist[:index] if self.loop else [])
            if queue:
                record = getattr(vn_audio_context(self.channel), "vn_music_room_owner", None)
                if not record or vn_ui_interface_key(record["task"]) != vn_ui_interface_key(task) or not vn_audio_owns(self.channel, record["claim"]): return
                vn_audio_queue(self.channel, ordered, self.loop)
                return
            previous = getattr(vn_audio_context(self.channel), "vn_music_room_owner", None)
            held = previous.get("hold") if previous and vn_audio_owns(self.channel, previous["claim"]) else None
            claim = vn_audio_play(self.channel, ordered[0], loop=self.loop, fadein=self.fadein, fadeout=self.fadeout, owner=vn_ui_interface_key(task), restart=True, playlist=ordered)
            vn_audio_context(self.channel).vn_music_room_owner = dict(task=task, claim=claim, hold=held if held is not None else vn_audio_hold_music())
            vn_audio_retain(self.channel)

        def stop(self, task=None):
            task = task or vn_audio_ui_task()
            record = getattr(vn_audio_context(self.channel), "vn_music_room_owner", None)
            if record and task and vn_ui_interface_key(record["task"]) == vn_ui_interface_key(task):
                vn_audio_stop(self.channel, self.fadeout, record["claim"])
                vn_audio_release_music(record.get("hold") or [])
                current = getattr(vn_audio_context(self.channel), "vn_music_room_owner", record)
                renpy.audio.audio.get_channel(self.channel).copy_context().vn_music_room_owner = dict(current, hold=None)
                vn_audio_retain(self.channel)

        def queue_if_playing(self):
            state = vn_audio_state(vn_audio_context(self.channel))
            if state and not state["ended"]: self.play(None, offset=0 if self.single_track else 1, queue=True)

        def next(self):
            state = vn_audio_state(vn_audio_context(self.channel))
            self.play(None, 1 if state and not state["ended"] else 0)

        def periodic(self, st):
            state = vn_audio_state(vn_audio_context(self.channel))
            current = state["path"] if state and state["started"] and not state["ended"] else ""
            if current != self.last_playing:
                self.last_playing = current
                renpy.run_action(self.action.get(current))

        def TogglePause(self):
            return VnMusicRoomPause(self, vn_audio_ui_task())

        def Control(self, operation, page_id=None, component_id=None):
            return VnMusicRoomControl(self, operation, vn_audio_ui_task(page_id, component_id))

        def Stop(self): return self.Control("stop")
        def Next(self): return self.Control("next")
        def Previous(self): return self.Control("previous")
        def ToggleLoop(self): return self.Control("loop")
        def ToggleShuffle(self): return self.Control("shuffle")

        def Play(self, filename=None, page_id=None, component_id=None):
            return VnMusicRoomPlay(self, filename, vn_audio_ui_task(page_id, component_id))

    class VnMusicRoomPause(Action):
        def __init__(self, room, task):
            self.room, self.task = room, task
            record = getattr(vn_audio_context(room.channel), "vn_music_room_owner", None)
            self.claim = record["claim"] if record and task and vn_ui_interface_key(record["task"]) == vn_ui_interface_key(task) else None
        def __call__(self):
            if self.get_sensitive(): vn_audio_pause(self.room.channel, not self.get_selected(), self.claim); renpy.restart_interaction()
        def get_selected(self): return self.get_sensitive() and vn_audio_context(self.room.channel).pause
        def get_sensitive(self):
            state = vn_audio_state(vn_audio_context(self.room.channel))
            return bool(self.task and vn_bp_task_alive(self.task) and vn_ui_component_task_alive(self.task) and self.claim and vn_audio_owns(self.room.channel, self.claim) and state and not state["ended"])

    class VnMusicRoomPlay(Action):
        def __init__(self, room, filename, task): self.room, self.filename, self.task = room, filename, task
        def __call__(self):
            if not self.get_sensitive(): return
            if self.get_selected() and vn_audio_context(self.room.channel).pause: vn_audio_pause(self.room.channel, False, getattr(vn_audio_context(self.room.channel), "vn_music_room_owner")["claim"])
            else: self.room.play(self.filename, task=self.task)
            renpy.restart_interaction()
        def get_sensitive(self): return bool(self.task and vn_bp_task_alive(self.task) and vn_ui_component_task_alive(self.task) and (self.filename is None or self.room.is_unlocked(self.filename)))
        def get_selected(self):
            state = vn_audio_state(vn_audio_context(self.room.channel))
            record = getattr(vn_audio_context(self.room.channel), "vn_music_room_owner", None)
            return bool(self.get_sensitive() and record and vn_ui_interface_key(record["task"]) == vn_ui_interface_key(self.task) and vn_audio_owns(self.room.channel, record["claim"]) and state and not state["ended"] and state["path"] == self.filename)
        def periodic(self, st): self.room.periodic(st); return .1

    class VnMusicRoomControl(VnMusicRoomPause):
        def __init__(self, room, operation, task):
            super(VnMusicRoomControl, self).__init__(room, task)
            self.operation = operation
            self.serial = vn_audio_context(room.channel).last_changed
        def get_sensitive(self):
            if self.operation in ("pause", "stop"): return super(VnMusicRoomControl, self).get_sensitive()
            return bool(self.task and vn_bp_task_alive(self.task) and vn_ui_component_task_alive(self.task) and vn_audio_context(self.room.channel).last_changed == self.serial)
        def get_selected(self):
            if self.operation in ("loop", "shuffle"): return bool(getattr(self.room, self.operation))
            return super(VnMusicRoomControl, self).get_selected() if self.operation == "pause" else False
        def __call__(self):
            if not self.get_sensitive(): return
            if self.operation == "pause": vn_audio_pause(self.room.channel, not self.get_selected(), self.claim)
            elif self.operation == "stop": self.room.stop(self.task)
            elif self.operation in ("next", "previous"):
                state = vn_audio_state(vn_audio_context(self.room.channel))
                offset = (1 if state and not state["ended"] else 0) if self.operation == "next" else -1
                self.room.play(offset=offset, task=self.task)
            else:
                setattr(self.room, self.operation, not getattr(self.room, self.operation))
                if self.operation == "shuffle": self.room.single_track = False
                state = vn_audio_state(vn_audio_context(self.room.channel))
                if state and not state["ended"]: self.room.play(offset=0 if self.room.single_track else 1, queue=True, task=self.task)
            renpy.restart_interaction()

    def vn_music_room_audio_prune():
        record = getattr(vn_audio_context("vn_musicroom"), "vn_music_room_owner", None)
        state = vn_audio_state(vn_audio_context("vn_musicroom"))
        if record and (not vn_bp_task_alive(record["task"]) or state and state["ended"] and vn_audio_owns("vn_musicroom", record["claim"])):
            vn_audio_stop("vn_musicroom", claim=record["claim"])
            vn_audio_release_music(record.get("hold") or [])
            renpy.audio.audio.get_channel("vn_musicroom").copy_context().vn_music_room_owner = None
            vn_audio_retain("vn_musicroom")

    config.interact_callbacks.append(vn_music_room_audio_prune)
    config.periodic_callbacks.append(vn_music_room_audio_prune)
`;
