extends Node2D

const LEDGES := [Vector3(105,438,210),Vector3(291,356,132),Vector3(465,285,125),
	Vector3(650,358,177),Vector3(839,266,147),Vector3(653,183,155),Vector3(437,131,136),Vector3(246,180,120)]
var pos := Vector2(70,420)
var vy := 0.0
var grace := 0.1
var buffer := 0.0
var gems: Array[Vector2] = []
var foes: Array[Vector2] = [Vector2(650,338),Vector2(650,163)]

func _ready() -> void:
	for i in range(1,LEDGES.size()):
		gems.append(Vector2(LEDGES[i].x,LEDGES[i].y-30))

func snapshot() -> Dictionary:
	return Studio.snapshot(pos)

func _physics_process(dt: float) -> void:
	if not Studio.tick(dt,"月潮灯塔　A/D 移动 · 空格跳跃 · 收齐 7 颗月石"):
		return
	buffer -= dt
	grace -= dt
	if Input.is_action_just_pressed("ui_accept") or Input.is_action_just_pressed("ui_up"):
		buffer = 0.13
	if buffer > 0 and grace > 0:
		vy = -535
		grace = 0
		buffer = 0
		Studio.cue(1.2)
	var feet := pos.y + 18.0
	pos.x = clampf(pos.x + Studio.motion().x * 292 * dt, 18, 942)
	vy += dt * 1180
	pos.y += vy * dt
	for ledge: Vector3 in LEDGES:
		if absf(pos.x - ledge.x) < ledge.z / 2 + 9 and feet <= ledge.y and pos.y+18 >= ledge.y and vy >= 0:
			pos.y = ledge.y - 18
			vy = 0
			grace = 0.1
	for i in foes.size():
		foes[i].x = 650 + 55 * sin(i * 3 + Studio.elapsed * 2)
		if pos.y > 565 or pos.distance_to(foes[i]) < 23:
			Studio.hp -= 1
			pos = Vector2(70,420)
			vy = 0
			Studio.cue(0.3,true)
	for i in range(gems.size()-1,-1,-1):
		if gems[i].distance_to(pos) < 30:
			gems.remove_at(i)
			Studio.score += 1
			Studio.cue(1.65)
	if gems.is_empty():
		Studio.phase = "won"
	queue_redraw()

func _draw() -> void:
	draw_rect(Rect2(0,0,960,540),Color("15294e"))
	draw_circle(Vector2(800,150),95,Color("355689"))
	for i in 90:
		draw_circle(Vector2(fposmod(i*153-pos.x*.04,960),i*i*19%540),i%3+1,Color("98ccfc"))
	for i in 24:
		draw_circle(Vector2(45*i-pos.x*.08,560+sin(i)*36),95,Color("29426a"))
	for l: Vector3 in LEDGES:
		draw_set_transform(Vector2(l.x,l.y),0,Vector2(l.z/100,1))
		draw_colored_polygon(PackedVector2Array([Vector2(-50,0),Vector2(50,0),Vector2(47,19),Vector2(30,13),Vector2(5,48),Vector2(-21,22),Vector2(-39,31)]),Color("7266a9"))
		draw_rect(Rect2(-50,0,100,9),Color("93f7de"))
	for g in gems:
		draw_set_transform(g,0)
		draw_colored_polygon(PackedVector2Array([Vector2(0,-11),Vector2(8,0),Vector2(0,11),Vector2(-8,0)]),Color("ffcf56"))
	for foe in foes:
		draw_set_transform(foe,0)
		draw_circle(Vector2.ZERO,15,Color("fa6075"))
		draw_line(Vector2(-9,-3),Vector2(9,-3),Color("712a55"),6)
	draw_set_transform(pos,Studio.motion().x*.18)
	draw_colored_polygon(PackedVector2Array([Vector2(0,-19),Vector2(19,13),Vector2(7,10),Vector2(0,18),Vector2(-7,10),Vector2(-19,13)]),Color("b2fff2"))
	draw_circle(Vector2.ZERO,6,Color("127590"))
