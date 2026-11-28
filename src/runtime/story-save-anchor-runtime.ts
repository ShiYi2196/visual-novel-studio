export const storySaveAnchorRuntime = `python early hide:
    def vn_install_story_save_anchors(script):
        merge_names = script.merge_names
        assign_names = script.assign_names

        def story_anchors(statements):
            anchors = {}
            previous = None
            for statement in renpy.script.collapse_stmts(statements):
                if isinstance(statement, renpy.ast.Say):
                    identity = getattr(statement, "identifier", None)
                    if isinstance(identity, str) and identity.startswith("vn_say_") and statement.explicit_identifier:
                        anchors[(identity, "say")] = statement
                        if isinstance(previous, renpy.ast.Python) and previous.code.source.strip() == "renpy.checkpoint(hard=False)":
                            anchors[(identity, "checkpoint")] = previous
                previous = statement
            return anchors

        def merge_story_names(old, new, used_names):
            if new and new[0].filename == "game/story.rpy":
                old_anchors = story_anchors(old)
                new_anchors = story_anchors(new)
                for identity, statement in new_anchors.items():
                    previous = old_anchors.get(identity)
                    if statement.name is None and previous is not None and previous.name is not None and previous.name not in used_names:
                        statement.name = previous.name
                        used_names.add(previous.name)
                    elif statement.name is None:
                        statement.name = ("vns.story.anchor", *identity)
                used_names.update(statement.name for statement in old_anchors.values() if statement.name is not None)
            merge_names(old, new, used_names)

        def assign_story_names(statements, filename):
            if filename == "game/story.rpy":
                for identity, statement in story_anchors(statements).items():
                    if statement.name is None:
                        statement.name = ("vns.story.anchor", *identity)
            assign_names(statements, filename)

        script.merge_names = merge_story_names
        script.assign_names = assign_story_names

    vn_install_story_save_anchors(renpy.game.script)
`;
