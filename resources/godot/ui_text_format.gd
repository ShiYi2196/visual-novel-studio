extends RefCounted

const BASE := 1000000000
const FRACTION_BITS := 52


static func _round_digits(digits: String, discard: int) -> String:
	if discard <= 0:
		return digits + "0".repeat(-discard)
	var keep := digits.length() - discard
	if keep < 0:
		return "0"
	var whole := digits.left(keep)
	if digits[keep] < "5":
		return whole if keep > 0 else "0"
	var head := whole.rstrip("9")
	var rounded := "1" if head.is_empty() else head.left(-1) + str(int(head[-1]) + 1)
	return rounded + "0".repeat(keep - head.length())


static func _scaled_digits(value: float, places: int) -> String:
	if value < 1e-16:
		return "0"
	if value == floorf(value) and value < 9007199254740992.0:
		return str(int(value)) + "0".repeat(places)
	var bytes := PackedByteArray()
	bytes.resize(8)
	bytes.encode_double(0, value)
	var bits := bytes.decode_s64(0)
	var shift := (bits >> FRACTION_BITS) - 1023 - FRACTION_BITS
	var leading := 1 << FRACTION_BITS
	var mantissa := leading | (bits & (leading - 1))
	while shift < 0 and (mantissa & 1) == 0:
		mantissa >>= 1
		shift += 1
	var groups: Array[int] = [mantissa % BASE]
	if mantissa >= BASE:
		@warning_ignore("integer_division")
		groups.append(mantissa / BASE)
	var remaining := absi(shift)
	while remaining > 0:
		var step := mini(remaining, 12 if shift < 0 else 29)
		var factor := int(5 ** step) if shift < 0 else 1 << step
		var carry := 0
		for index in groups.size():
			var product := groups[index] * factor + carry
			groups[index] = product % BASE
			@warning_ignore("integer_division")
			carry = product / BASE
		if carry > 0:
			groups.append(carry)
		remaining -= step
	var digits := str(groups.back())
	for index in range(groups.size() - 2, -1, -1):
		digits += "%09d" % groups[index]
	return _round_digits(digits, maxi(0, -shift) - places)


static func _number(value: float, options: Dictionary) -> String:
	var decimals := clampi(int(options.get("decimals", 2)), 0, 12)
	var percent: bool = options.get("number") == "percent"
	var digits := _scaled_digits(absf(value), decimals + (2 if percent else 0))
	var negative := "-" if value < 0.0 and digits != "0" else ""
	if decimals > 0:
		digits = digits.lpad(decimals + 1, "0")
		digits = digits.left(-decimals) + "." + digits.right(decimals)
		if options.get("trimZeros", true):
			digits = digits.rstrip("0").trim_suffix(".")
	return negative + digits + ("%" if percent else "")


static func display(value: Variant, options: Dictionary = {}) -> String:
	var text: String
	if value is bool:
		text = options.get("trueText", "开启") if value else options.get("falseText", "关闭")
	elif value is int or (value is float and is_finite(value)):
		if value == 0 and options.has("zeroText"):
			return options.zeroText
		text = _number(value, options)
	elif value is String:
		if value.is_empty() and options.has("emptyText"):
			return options.emptyText
		text = value
	else:
		return options.get("emptyText", "")
	return options.get("prefix", "") + text + options.get("suffix", "")
