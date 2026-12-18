extends Node3D

var hero: Node3D
var player: AnimationPlayer
var skeleton: Skeleton3D

func _ready() -> void:
    var camera := Camera3D.new()
    camera.position = Vector3(0.0, 1.0, 3.3)
    camera.fov = 42
    add_child(camera)
    for angle in [-38, 132]:
        var light := DirectionalLight3D.new()
        light.rotation_degrees = Vector3(-36, angle, 0)
        light.light_color = Color("ffecc7") if angle < 0 else Color("82c4ff")
        light.light_energy = 2.4
        add_child(light)
    hero = load("res://hero.glb").instantiate()
    add_child(hero)
    hero.position.x = -0.6
    skeleton = hero.find_children("*", "Skeleton3D", true, false)[0]
    player = hero.find_children("*", "AnimationPlayer", true, false)[0]
    for clip in ["idle", "walk"]:
        player.get_animation(clip).loop_mode = Animation.LOOP_LINEAR
    player.play("idle")

func _input(event: InputEvent) -> void:
    if event is InputEventKey and event.is_pressed() and not event.is_echo() and event.keycode == KEY_D:
        hero.position.x += 1.2
        player.play("walk")

func snapshot() -> Dictionary:
    return {"x": hero.position.x, "bones": skeleton.get_bone_count(),
            "clip": player.current_animation, "time": player.current_animation_position}
