import { declaredUiComponents, type GameListKey, type Project } from '../core/model';
import { gameData } from '../core/game-data';
import { projectGameDataInUse } from '../core/game-data-usage';
import { pythonLiteral } from './literals';

/** The story notes each spoken line only for works whose pages or blueprints read it. */
export function tracksGameLine(project: Project): boolean {
  const used = projectGameDataInUse(project);
  return used.has('speaker') || used.has('hasSpeaker') || used.has('dialogue');
}

/** The lists some panel of the work is repeated for, under any interface scheme. */
export function gameListsInUse(project: Project): Set<GameListKey> {
  return new Set(declaredUiComponents(project).flatMap(component => component.repeat ? [component.repeat.source] : []));
}

/**
 * The game side of 游戏数据 (core/game-data.ts): one function answers for every
 * value a work reads, another for every list. Values are derived when asked
 * for, from state the story already keeps and rolls back, so there is nothing
 * of their own to save. A work that reads none gets no file and compiles
 * exactly as before.
 */
export function createGameDataRuntime(project: Project): string | undefined {
  const lists = gameListsInUse(project);
  const values = projectGameDataInUse(project);
  if (!values.size && !lists.size) return;
  const speakers = Object.fromEntries(project.characters.map(character => [character.id, character.name]));
  // What a record's values are while no row is being drawn.
  const blank = Object.fromEntries(gameData.filter(entry => entry.list && (entry.list === 'history' || entry.list === 'choices' || lists.has(entry.list) || values.has(entry.key)))
    .map(entry => [entry.key, entry.type === 'boolean' ? false : entry.type === 'number' ? 0 : '']));
  return `# Read-only engine values for property sources and blueprint reads.
default vn_game_line = None

init python:
    vn_game_data_speakers = ${pythonLiteral(speakers)}
    vn_game_row_blank = ${pythonLiteral(blank)}

    def vn_game_row(record=None):
        # The record of the row being drawn. It lives on the function, like the
        # interface's other passing state, so it is never saved or rolled back.
        vn_game_row.record = record

    def vn_game_data(key):
        if key in vn_game_row_blank:
            record = getattr(vn_game_row, "record", None)
            return record.get(key, vn_game_row_blank[key]) if record else vn_game_row_blank[key]
        if key in ("speaker", "hasSpeaker", "dialogue"):
            # (speaker id, plain words) of the line whose words last appeared.
            line = getattr(store, "vn_game_line", None)
            if key == "dialogue":
                return line[1] if line else ""
            if key == "hasSpeaker":
                return bool(line and line[0])
            return vn_game_data_speakers.get(line[0], "") if line else ""
        if key in ("chapter", "scene"):
            return vn_story_nodes.get(getattr(store, "vn_current_node", None), {}).get(key) or ""
        if key == "skipping":
            return bool(renpy.is_skipping())
        if key == "autoForward":
            return bool(renpy.game.preferences.afm_enable)
        raise Exception("未知的游戏数据：" + str(key))

    def vn_game_plain(words):
        # Text as the player read it: no tags, and a written brace is one brace.
        return renpy.filter_text_tags(str(words or ""), allow=[]).replace("{{", "{")

    def vn_game_choice_key(item):
        action = getattr(item, "action", None)
        return repr((getattr(action, "location", None), getattr(action, "value", None)))

${lists.has('saveSlots') ? `    def vn_game_save_row(slot, page, mode, owner, generation):
        action = FileSave(slot, page=page) if mode == "save" and page != "auto" else FileLoad(slot, page=page)
        loadable = bool(FileLoadable(slot, page=page))
        stamp = (loadable, FileJson(slot, "_ctime", page=page), FileTime(slot, page=page, format="%Y-%m-%d %H:%M:%S"))
        sensitive = bool(action.get_sensitive())
        return dict(_source="saveSlots", _key=repr((mode, page, slot)), _token=owner, _generation=generation, _version=stamp,
            _action=action, _thumbnail=(page, slot) if loadable else None, _enabled=sensitive, _selected=bool(action.get_selected()),
            saveSlotLabel="%02d" % slot, saveSlotTime=FileTime(slot, page=page, format="%Y-%m-%d %H:%M", empty="空存档"),
            saveSlotEmpty=not loadable, saveSlotEnabled=sensitive)

` : ''}${lists.has('galleryEntries') ? `    def vn_game_gallery_row(entry, options, owner, generation):
        variants = [variant for variant in entry["variants"] if vn_gallery_unlocked(variant)]
        paths = [variant["path"] for variant in variants]
        locked = not paths
        thumb = entry.get("thumbnailPath")
        # A cover that is itself a locked variant must not reveal that variant.
        if not locked and (not thumb or any(variant["path"] == thumb for variant in entry["variants"]) and thumb not in paths):
            thumb = paths[0]
        action = None if locked else Show("vn_gallery_image", asset_paths=paths, fit=options["fit"], end_action=options["endAction"], show_controls=options["showControls"])
        return dict(_source="galleryEntries", _key=entry["id"], _token=owner, _generation=generation, _version=tuple(paths),
            _action=action, _thumbnail=options.get("lockedPath") if locked else thumb, _enabled=not locked,
            galleryTitle="未解锁" if locked else entry["name"], galleryLocked=locked, galleryVariantCount=len(paths))

` : ''}    def vn_game_list(key, items=None):
        # The list's records, oldest first; each is what its values read as.
        if key == "history":
            records = []
            for entry in getattr(store, "_history_list", None) or []:
                words = vn_game_plain(getattr(entry, "what", None))
                if not words:
                    continue
                who = vn_game_plain(getattr(entry, "who", None))
                records.append({"historySpeaker": who, "historyHasSpeaker": bool(who), "historyDialogue": words})
            return records
        if key == "choices":
            screen = vn_ui_native_page_displayable("ui:choice")
            if items is None:
                items = screen.scope.get("items", []) if screen is not None else []
            session = vn_ui_native_page_scope("ui:choice") if screen is not None else None
            token = session.get("token") if session else None
            return [{"_source": "choices", "_key": vn_game_choice_key(item), "_token": token,
                "choiceText": vn_game_plain(item.caption),
                "choiceEnabled": bool(item.action and renpy.display.behavior.is_sensitive(item.action)),
                "choiceSelected": bool(item.action and renpy.display.behavior.is_selected(item.action))}
                for item in items if getattr(item, "action", None) is not None]
        raise Exception("未知的数据列表：" + str(key))
`;
}
