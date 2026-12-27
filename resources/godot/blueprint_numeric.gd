extends RefCounted

const Run = preload("res://blueprint_run.gd")
const INPUTS := {
	"core.numeric.clamp": ["数值", "最小值", "最大值"],
	"core.numeric.abs": ["数值"],
	"core.numeric.round": ["数值"],
	"core.numeric.inRange": ["数值", "最小值", "最大值", "包含最小值", "包含最大值"],
	"core.numeric.nearlyEqual": ["数值 A", "数值 B", "允许误差"],
	"core.numeric.mapRange": ["数值", "输入起点", "输入终点", "输出起点", "输出终点", "限制输入范围"],
	"core.numeric.lerp": ["起点", "终点", "比例", "限制比例到 0～1"],
}


static func boolean_pin(operation: String, index: int) -> bool:
	match operation:
		"core.numeric.inRange", "core.numeric.lerp":
			return index >= 3
		"core.numeric.mapRange":
			return index == 5
	return false


static func calculate(operation: String, values: Array, mode: Variant, current_run: Run) -> Variant:
	var first: float = values[0]
	if operation in ["core.numeric.clamp", "core.numeric.inRange"] and values[1] > values[2]:
		return current_run.fail("最小值不能大于最大值。")
	match operation:
		"core.numeric.clamp":
			return clampf(first, values[1], values[2])
		"core.numeric.abs":
			return absf(first)
		"core.numeric.round":
			match mode:
				"nearest":
					var magnitude := absf(first)
					var whole := floorf(magnitude)
					if magnitude - whole >= 0.5:
						whole += 1.0
					return -whole if first < 0.0 else whole
				"floor":
					return floorf(first)
				"ceil":
					return ceilf(first)
				"truncate":
					return ceilf(first) if first < 0.0 else floorf(first)
				_:
					return current_run.fail("请选择有效的取整方式。")
		"core.numeric.inRange":
			var above: bool = first >= values[1] if values[3] else first > values[1]
			var below: bool = first <= values[2] if values[4] else first < values[2]
			return above and below
		"core.numeric.nearlyEqual":
			if values[2] < 0:
				return current_run.fail("允许误差不能是负数。")
			return absf(first - values[1]) <= values[2]
		"core.numeric.mapRange":
			var span: float = values[2] - values[1]
			if span == 0.0:
				return current_run.fail("输入起点和终点不能相等。")
			var offset: float = first - values[1]
			if not is_finite(span) or not is_finite(offset):
				return current_run.fail("映射区间计算超出有限数值范围。")
			var alpha := offset / span
			if values[5]:
				alpha = clampf(alpha, 0.0, 1.0)
			return values[3] * (1.0 - alpha) + values[4] * alpha
		"core.numeric.lerp":
			var alpha: float = clampf(values[2], 0.0, 1.0) if values[3] else values[2]
			return first * (1.0 - alpha) + values[1] * alpha
	return current_run.fail("未知数值操作：" + operation)
