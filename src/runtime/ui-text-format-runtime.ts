export function createUiTextFormatRuntime(): string {
  return `    def vn_ui_format_text(value, options=None):
        options = options or {}
        if value is None or isinstance(value, (int, float)) and not isinstance(value, bool) and not __import__("math").isfinite(value):
            return options.get("emptyText", "")
        if not isinstance(value, (str, int, float, bool)):
            return options.get("emptyText", "")
        if value == "" and "emptyText" in options:
            return options["emptyText"]
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value == 0 and "zeroText" in options:
            return options["zeroText"]
        if isinstance(value, bool):
            text = options.get("trueText", "开启") if value else options.get("falseText", "关闭")
        elif isinstance(value, (int, float)):
            decimals = max(0, min(12, int(options.get("decimals", 2))))
            percent = options.get("number") == "percent"
            numerator, denominator = abs(float(value)).as_integer_ratio()
            numerator *= 10 ** (decimals + (2 if percent else 0))
            rounded = (numerator * 2 + denominator) // (denominator * 2)
            digits = str(rounded).zfill(decimals + 1)
            text = digits[:-decimals] + "." + digits[-decimals:] if decimals else digits
            if value < 0 and rounded != 0:
                text = "-" + text
            if options.get("trimZeros", True) and "." in text:
                text = text.rstrip("0").rstrip(".")
            if percent:
                text += "%"
        else:
            text = value
        return options.get("prefix", "") + text + options.get("suffix", "")

`;
}
