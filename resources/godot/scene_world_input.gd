extends RefCounted

const DIRECTIONS := [Vector2.LEFT, Vector2.RIGHT, Vector2.UP, Vector2.DOWN]
const ARROWS := [KEY_LEFT, KEY_RIGHT, KEY_UP, KEY_DOWN]
const WASD := [KEY_A, KEY_D, KEY_W, KEY_S]
const KEYBOARDS := {"arrows": ARROWS, "wasd": WASD, "ijkl": [KEY_J, KEY_L, KEY_I, KEY_K]}
const DPAD := [JOY_BUTTON_DPAD_LEFT, JOY_BUTTON_DPAD_RIGHT, JOY_BUTTON_DPAD_UP, JOY_BUTTON_DPAD_DOWN]
const STICK_DEADZONE := 0.2

var pointer_mode := "auto"
var pointer := Vector2.ZERO
var _keys: Array = ARROWS
var _wasd := true
var _mover_keys: Dictionary[String, Array] = {}
var _gamepad_enabled := true
var _sticks: Dictionary[int, Vector2] = {}
var _buttons: Dictionary[int, Dictionary] = {}


func configure(settings: Dictionary, movers: Array = []) -> void:
	_mover_keys.clear()
	var uses_scene := movers.is_empty()
	for mover: Dictionary in movers:
		var control: String = mover.get("control", "scene")
		if control == "scene":
			uses_scene = true
		else:
			_mover_keys[mover.id] = KEYBOARDS[control]
	var keyboard: Variant = settings.get("keyboard", "wasd")
	var pointer_setting: Variant = settings.get("pointer", "auto")
	_keys = _custom_keys(settings.get("keys")) if keyboard == "custom" else ARROWS
	_wasd = uses_scene and keyboard == "wasd"
	_gamepad_enabled = uses_scene and settings.get("gamepad", true)
	pointer_mode = pointer_setting if pointer_setting in ["always", "off"] else "auto"
	if not uses_scene:
		_keys = []
		pointer_mode = "off"


static func _custom_keys(letters: Variant) -> Array:
	if not letters is Array or letters.size() != 4:
		return []
	var keys := []
	for letter: Variant in letters:
		if not letter is String or letter.length() != 1:
			return []
		var code: int = letter.unicode_at(0)
		if code < KEY_A or code > KEY_Z or code in keys:
			return []
		keys.append(code)
	return keys


func accepts_key(key: Key) -> bool:
	if key in _keys or (_wasd and key in WASD):
		return true
	for identity: String in _mover_keys:
		if key in _mover_keys[identity]:
			return true
	return false


func clear() -> void:
	pointer = Vector2.ZERO
	_sticks.clear()
	_buttons.clear()


func disconnect_gamepad(device: int) -> void:
	_sticks.erase(device)
	_buttons.erase(device)


func handle_gamepad(event: InputEvent) -> bool:
	if not _gamepad_enabled:
		return false
	if event is InputEventJoypadMotion and event.axis in [JOY_AXIS_LEFT_X, JOY_AXIS_LEFT_Y]:
		var stick: Vector2 = _sticks.get(event.device, Vector2.ZERO)
		var value := clampf(event.axis_value, -1.0, 1.0) if is_finite(event.axis_value) else 0.0
		if event.axis == JOY_AXIS_LEFT_X:
			stick.x = value
		else:
			stick.y = value
		if stick == Vector2.ZERO:
			_sticks.erase(event.device)
		else:
			_sticks[event.device] = stick
		return true
	if event is InputEventJoypadButton and event.button_index in DPAD:
		var held: Dictionary = _buttons.get_or_add(event.device, {})
		if event.pressed:
			held[event.button_index] = true
		else:
			held.erase(event.button_index)
			if held.is_empty():
				_buttons.erase(event.device)
		return true
	return false


static func _digital(held: Dictionary, keys: Array, wasd := false) -> Vector2:
	var direction := Vector2.ZERO
	for index in keys.size():
		if held.has(keys[index]) or (wasd and held.has(WASD[index])):
			direction += DIRECTIONS[index]
	return direction


static func _analog(stick: Vector2) -> Vector2:
	var magnitude := stick.length()
	if magnitude <= STICK_DEADZONE:
		return Vector2.ZERO
	var strength := (minf(magnitude, 1.0) - STICK_DEADZONE) / (1.0 - STICK_DEADZONE)
	return stick / magnitude * strength


func direction(pressed: Dictionary, mover_id: String = "") -> Vector2:
	if _mover_keys.has(mover_id):
		return _digital(pressed, _mover_keys[mover_id]).limit_length()
	var result := pointer
	if not pressed.is_empty():
		result += _digital(pressed, _keys, _wasd)
	for device: int in _buttons:
		result += _digital(_buttons[device], DPAD)
	for device: int in _sticks:
		result += _analog(_sticks[device])
	return result.limit_length()
