extends RefCounted

signal changed

const PageTriggers = preload("ui_page_triggers.gd")
const PageProperties = preload("ui_page_properties.gd")

var id: String
var values: Dictionary
var triggers := PageTriggers.new()
var properties := PageProperties.new()


func _init(page: Dictionary = {}, saved: Dictionary = {}, timers: Array = [], overrides: Dictionary = {}) -> void:
	id = page.get("pageId", "")
	values = page.get("pageDefaults", {}).duplicate() if saved.is_empty() else saved.duplicate()
	triggers.setup(page, timers)
	properties.setup(page, overrides)


func apply(updates: Dictionary, edits: PageProperties) -> bool:
	var modified := not updates.is_empty() and updates != values
	if modified:
		values.merge(updates, true)
	if edits != null and edits.overrides != properties.overrides:
		properties.overrides = edits.overrides
		modified = true
	return modified
