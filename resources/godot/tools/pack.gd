extends SceneTree


func _init() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() not in [2, 3]:
		printerr("打包需要资源清单和输出路径。")
		quit(1)
		return
	var files: Variant = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	if not files is Dictionary or not files.has("res://project.godot") or not files.has("res://story.json"):
		printerr("游戏资源清单无效，或缺少工程设置和剧情。")
		quit(2)
		return
	if args.size() == 3:
		var entry := load("res://web_player.gd") as Script
		if entry == null or not entry.can_instantiate():
			printerr("网页播放器入口无法解析，请检查播放器和发布工具版本。")
			quit(2)
			return
		var font := FontFile.new()
		if not files.has(args[2]) or font.load_dynamic_font(files[args[2]]) != OK or font.get_supported_chars().is_empty():
			printerr("无法解码网页主题字体，请选择完整的 TTF 或 OTF 字体。")
			quit(2)
			return
	var packer := PCKPacker.new()
	if packer.pck_start(args[1]) != OK:
		printerr("无法创建资源包，请检查导出位置和磁盘空间。")
		quit(2)
		return
	for resource in files:
		if packer.add_file(resource, files[resource]) != OK:
			printerr("无法写入资源：", resource)
			quit(3)
			return
	if packer.flush() != OK:
		printerr("无法完成资源包写入，请检查可用磁盘空间。")
		quit(4)
		return
	print("VNS_RELEASE_PACKED ", files.size())
	quit(0)
