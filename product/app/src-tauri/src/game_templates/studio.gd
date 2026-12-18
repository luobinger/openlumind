extends CanvasLayer

var hp := 4
var score := 0
var phase := "playing"
var elapsed := 0.0
var freeze := 0.0
var status := Label.new()
var notice := Label.new()
var audio := AudioStreamPlayer.new()

func _ready() -> void:
	for label: Label in [status, notice]:
		add_child(label)
		var panel := StyleBoxFlat.new()
		panel.bg_color = Color("0c1c35dc")
		panel.set_corner_radius_all(12)
		panel.set_content_margin_all(12)
		panel.set_border_width_all(1)
		panel.border_color = Color("9de1de70")
		label.add_theme_stylebox_override("normal", panel)
		label.add_theme_color_override("font_color", Color("b2fff2"))
		label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	status.position = Vector2(14, 12)
	status.custom_minimum_size.x = 932
	notice.position = Vector2(200, 236)
	notice.custom_minimum_size.x = 560
	notice.add_theme_font_size_override("font_size", 21)
	add_child(audio)
	var wav := AudioStreamWAV.new()
	wav.format = AudioStreamWAV.FORMAT_16_BITS
	wav.mix_rate = 22050
	var data := PackedByteArray()
	data.resize(8192)
	for i in 4096:
		var t := float(i) / 22050.0
		var tone := sin(TAU * t * (360.0 + 420.0 * t)) + 0.4 * sin(TAU * t * 540.0)
		data.encode_s16(i * 2, int(8200.0 * tone * exp(-25.0 * t)))
	wav.data = data
	audio.stream = wav
	audio.max_polyphony = 5

func cue(pitch: float, hit := false) -> void:
	# 无头模式下 Dummy 不消费加速运行时的音频队列，退出会遗留每次播放的引用。
	if AudioServer.get_driver_name() != "Dummy":
		audio.pitch_scale = pitch * randf_range(0.95,1.05)
		audio.play()
	if hit:
		freeze = 0.05

func snapshot(pos: Vector2) -> Dictionary:
	return {"scene":phase,"x":pos.x,"y":pos.y,"hp":hp,"score":score,"fps":Engine.get_frames_per_second()}

func motion() -> Vector2:
	var v := Input.get_vector("ui_left","ui_right","ui_up","ui_down")
	v.x += float(Input.is_key_pressed(KEY_D)) - float(Input.is_key_pressed(KEY_A))
	v.y += float(Input.is_key_pressed(KEY_S)) - float(Input.is_key_pressed(KEY_W))
	return v.limit_length(1.0)

func _input(e: InputEvent) -> void:
	if e is InputEventKey and e.pressed and not e.echo:
		match e.keycode:
			KEY_M: AudioServer.set_bus_mute(0, not AudioServer.is_bus_mute(0))
			KEY_ESCAPE:
				if phase in ["paused", "playing"]:
					phase = "paused" if phase == "playing" else "playing"
			KEY_R:
				hp = 4
				score = 0
				phase = "playing"
				elapsed = 0
				freeze = 0
				get_tree().reload_current_scene.call_deferred()

func tick(dt: float, text: String) -> bool:
	if hp <= 0:
		phase = "lost"
	status.text = "%s　HP %d　得分 %d　Esc 暂停 · M 声音 · R 重开" % [text,hp,score]
	notice.visible = phase != "playing"
	notice.text = {"paused":"暂停 · Esc 继续","won":"胜利 · R 重开","lost":"挑战失败 · R 重开","draft":"选择升级　1 急速射击　2 加固护盾　3 超频"}.get(phase, "")
	freeze -= dt
	if phase != "playing" or freeze > 0:
		return false
	elapsed += dt
	return true
