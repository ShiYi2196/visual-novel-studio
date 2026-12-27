extends RefCounted

signal changed(identity: String)

const StoryState = preload("story_state.gd")
const TextFormat = preload("ui_text_format.gd")

var release := false
var title := ""
var variables: Dictionary = {}
var preferences: Dictionary = {}
var dialogue_opacity := 0.9
var _state: StoryState
var audio: Node
var _matches: Callable
var dispatch: Callable
var write_parameter: Callable
var button_event: Callable
var confirm: Callable


func configure(book: Dictionary) -> void:
	release = book.get("release", false)
	title = book.get("name", "")
	dialogue_opacity = clampf(book.get("ui", {}).get("dialogueOpacity", 0.9), 0.0, 1.0)
	variables = book.get("variables", {})
	preferences = book.get("preferences", {})
	changed.emit("")


func bind_state(state: StoryState, matches: Callable) -> void:
	if _state != null:
		_state.variable_changed.disconnect(_variable_changed)
		_state.preferences_changed.disconnect(_preferences_changed)
	_state = state
	_matches = matches
	_state.variable_changed.connect(_variable_changed)
	_state.preferences_changed.connect(_preferences_changed)
	_preferences_changed(false, false, false)


func _variable_changed(identity: String) -> void:
	variables = _state.variables
	changed.emit(identity)


func _preferences_changed(_audio: bool, _reading: bool, _opacity: bool) -> void:
	preferences = _state.preferences
	_variable_changed("")


func update_dialogue(values: Dictionary, player: float) -> void:
	if _state != null:
		return
	variables = values
	preferences = preferences.merged({"dialogueOpacity": player}, true)
	changed.emit("")


func page_for(local: Dictionary) -> StoryState.PageInstance:
	if local.has("panel"):
		return local.panel
	return _state.current_page if _state != null else null


func _atom(atom: Dictionary, source: Dictionary, tooltip: String, local: Dictionary) -> Variant:
	match atom.kind:
		"variable": return variables.get(atom.variableId)
		"row": return local.get("row", {}).get(atom.field)
		"pageInput": return local.get("inputs", {}).get(atom.parameterId) if local.get("pageId") == atom.pageId else null
		"pageState":
			var page := page_for(local)
			if page != null and page.id == atom.pageId:
				return page.values.get(atom.variableId)
			return null
		"gameData": return local.get("gameData", {}).get(atom.field)
		"stepOutput": return local.get("stepOutputs", {}).get(atom.stepId, {}).get(atom.outputId)
		"planInput": return local.get("planInputs", {}).get(atom.inputId)
		"system": return local.get("system", {}).get(atom.field)
		"literal": return atom.value
		"resource": return atom.id
		"design": return source.get("design")
		"content":
			if atom.binding == "title":
				return title
			if atom.binding == "confirmation":
				return local.get("inputs", {}).get(local.get("messageId", ""), "")
			return tooltip
		"preference":
			if atom.has("characterId"):
				return preferences.get("characterVolumes", {}).get(atom.characterId, preferences.get(atom.key))
			return preferences.get(atom.key)
	return null


func _base(source: Dictionary, tooltip: String, local: Dictionary) -> Variant:
	var base: Dictionary = source.base
	match base.kind:
		"select":
			var selected: Variant = _atom(base.condition, source, tooltip, local)
			if not selected is bool:
				return null
			return _atom(base.whenTrue if selected else base.whenFalse, source, tooltip, local)
		"template":
			var text := ""
			for part: Variant in base.parts:
				var value: Variant = part if part is String else _atom(part, source, tooltip, local)
				if value == null or value is Dictionary or value is Array:
					return null
				if value is bool:
					text += "是" if value else "否"
				elif value is float:
					text += JSON.stringify(value).trim_suffix(".0")
				else:
					text += str(value)
				if text.length() > 32768:
					return null
			return text
	return _atom(base, source, tooltip, local)


static func _modify(value: Variant, modifier: Dictionary) -> Variant:
	match modifier.kind:
		"transform":
			if not value is Dictionary:
				return null
			var result: Dictionary = value.duplicate(true)
			for field: String in modifier.value:
				var delta: float = modifier.value[field]
				var base: float = result.get(field, 0.0 if modifier.operation == "offset" else 1.0)
				match modifier.operation:
					"override": result[field] = delta
					"offset": result[field] = base + delta
					"scale": result[field] = base * delta
					_: return null
				if not is_finite(result[field]):
					return null
			return result
		"number", "clamp":
			if not (value is float or value is int):
				return null
			if modifier.kind == "clamp":
				return clampf(value, modifier.min, modifier.max)
			var amount := float(modifier.value)
			match modifier.operation:
				"add": return value + amount
				"subtract": return value - amount
				"multiply": return value * amount
				"divide": return value / amount if amount != 0.0 else null
		"format": return TextFormat.display(value, modifier.format)
		"affix": return modifier.get("prefix", "") + value + modifier.get("suffix", "") if value is String else null
		"color", "opacity":
			if modifier.kind == "opacity" and (value is float or value is int):
				return clampf(value * modifier.factor, 0.0, 1.0)
			if not value is String or not Color.html_is_valid(value):
				return null
			var color := Color.html(value)
			if modifier.kind == "opacity":
				color.a *= modifier.factor
			else:
				color = color.lerp(Color.html(modifier.color), modifier.amount)
			return "#" + color.to_html(true)
	return null


func evaluate(source: Dictionary, tooltip: String = "", local: Dictionary = {}) -> Variant:
	if source.has("override"):
		var page := page_for(local)
		var override_info: Dictionary = source.override
		var channel: StoryState.PageProperties
		if _state != null and _state.hud_id == override_info.pageId:
			channel = _state.hud_properties
		elif page != null and page.id == override_info.pageId:
			channel = page.properties
		if channel != null:
			var presented: Variant = channel.display(override_info.key)
			if presented != null:
				return presented
	if source.has("condition"):
		if not _matches.is_valid() or not variables.has_all(source.get("parameters", [])):
			return null
		return _matches.call(source.condition)
	var value: Variant = _base(source, tooltip, local)
	if value == null:
		return null
	for modifier: Dictionary in source.get("modifiers", []):
		if not modifier.get("enabled", true):
			continue
		value = _modify(value, modifier)
		if value == null or (value is float and not is_finite(value)):
			return null
	if source.has("transformField"):
		if not value is Dictionary or not _valid_transform(value):
			return null
		value = value.get(source.transformField, source.fallback)
	if source.has("format"):
		value = TextFormat.display(value, source.format)
	var compatible := StoryState.same_value_type(source.initial, value)
	if source.get("valueType") == "uiTransform":
		compatible = value is Dictionary and _valid_transform(value)
	elif source.get("valueType") == "list":
		compatible = value is Array
	if not compatible or (value is String and value.length() > 32768):
		return null
	return value


func read(source: Dictionary, tooltip: String = "", local: Dictionary = {}) -> Variant:
	var value: Variant = evaluate(source, tooltip, local)
	return source.initial if value == null else value


func evaluate_inputs(sources: Dictionary, tooltip: String, local: Dictionary) -> Variant:
	var values := {}
	for identity: String in sources:
		var value: Variant = evaluate(sources[identity], tooltip, local)
		if value == null:
			return null
		values[identity] = value.duplicate(true) if value is Dictionary or value is Array else value
	return values


static func _valid_transform(value: Dictionary) -> bool:
	for field in value:
		if not field is String or not (value[field] is float or value[field] is int) or not is_finite(value[field]):
			return false
		match field:
			"x", "y", "scaleX", "scaleY", "rotation":
				continue
			"width", "height":
				if value[field] >= 0.0:
					continue
			"anchorX", "anchorY", "pivotX", "pivotY", "opacity":
				if value[field] >= 0.0 and value[field] <= 1.0:
					continue
			_:
				return false
		return false
	return true
