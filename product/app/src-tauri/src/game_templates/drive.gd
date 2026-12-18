extends SceneTree

## 从项目设置读取实际入口，避免验收脚本绕开错误的场景配置。
func _initialize() -> void:
	run.call_deferred()

func key(code: Key, pressed: bool) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.physical_keycode = code
	event.pressed = pressed
	Input.parse_input_event(event)

func run() -> void:
	var entry := str(ProjectSettings.get_setting("application/run/main_scene"))
	if change_scene_to_file(entry) != OK:
		quit(1)
		return
	await scene_changed
	await physics_frame
	var start: Dictionary = current_scene.snapshot()
	var first := current_scene.get_instance_id()
	key(KEY_D, true)
	key(KEY_SPACE, true)
	for i in 12:
		await physics_frame
	key(KEY_SPACE, false)
	key(KEY_ESCAPE, true)
	await physics_frame
	key(KEY_ESCAPE, false)
	await physics_frame
	var paused: Dictionary = current_scene.snapshot()
	for i in 10:
		await physics_frame
	var held: Dictionary = current_scene.snapshot()
	key(KEY_ESCAPE, true)
	await physics_frame
	key(KEY_ESCAPE, false)
	for i in 8:
		await physics_frame
	key(KEY_D, false)
	var resumed: Dictionary = current_scene.snapshot()
	key(KEY_R, true)
	await physics_frame
	key(KEY_R, false)
	for i in 6:
		await physics_frame
	var reset: Dictionary = current_scene.snapshot()
	var ok: bool = paused.x > start.x and paused.scene == "paused" and paused.x == held.x and paused.y == held.y
	ok = ok and resumed.scene == "playing" and resumed.x > held.x
	ok = ok and first != current_scene.get_instance_id() and reset.hp == 4 and reset.score == 0
	ok = ok and reset.scene == "playing" and reset.x == start.x and reset.y == start.y
	print("INPUT ", [start.x, paused.x, held.x, resumed.x, reset.x], " reset=", ok)
	quit(0 if ok else 1)
