extends Node3D

const ARENA := "{{ENGINE}}" == "godot-arena"
var pos := Vector2.ZERO if ARENA else Vector2(0,6)
var enemies: Array[Vector2] = []
var shots: Array[Vector4] = []
var gems: Array[Vector2] = []
var pilot := Node3D.new()
var dots: MultiMesh
var pulses: MultiMesh
var stars: MultiMesh
var shield := 0.0
var cooldown := 0.0
var dash := 0.0
var wave := 0.0
var index := 0
var speed := 8.0
var delay := 0.49
var xp := 0

## 碰撞使用水平面坐标，透视与俯视共用同一份世界单位。
func point(v: Vector2) -> Vector3:
	return Vector3(v.x, 1, v.y)

func surface(color: Color, lit: bool) -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	mat.albedo_color = color
	mat.metallic = 0.32
	mat.roughness = 0.45
	mat.emission_enabled = lit
	mat.emission = color
	mat.emission_energy_multiplier = 1.7
	return mat

func batch(mesh: PrimitiveMesh, color: Color) -> MultiMesh:
	var instances := MultiMeshInstance3D.new()
	add_child(instances)
	mesh.material = surface(color,true)
	var pool := MultiMesh.new()
	pool.transform_format = MultiMesh.TRANSFORM_3D
	pool.mesh = mesh
	pool.instance_count = 128
	pool.visible_instance_count = 0
	instances.multimesh = pool
	return pool

func part(parent: Node3D, mesh: PrimitiveMesh, color: Color, at: Vector3, size: Vector3, lit := false) -> void:
	var node := MeshInstance3D.new()
	parent.add_child(node)
	node.mesh = mesh
	node.material_override = surface(color,lit)
	node.position = at
	node.scale = size

func _ready() -> void:
	add_child(pilot)
	part(pilot,SphereMesh.new(),Color("73ede5"),Vector3.ZERO,Vector3(0.7,0.5,2))
	part(pilot,SphereMesh.new(),Color("173850"),Vector3(0,0.18,-0.15),Vector3(0.45,0.5,1))
	for side: int in [-1,1]:
		part(pilot,PrismMesh.new(),Color("bafff5"),Vector3(side*0.45,0,0.15),Vector3(1,0.16,0.75))
		part(pilot,SphereMesh.new(),Color("43fcea"),Vector3(side*0.5,0,0.6),Vector3(0.2,0.2,0.6),true)
	part(self,CylinderMesh.new(),Color("193c5a"),Vector3(0,-0.5,0),Vector3(56,0.5,56))
	for r: float in [5.0,10.0,15.0,20.0,25.0]:
		var ring := TorusMesh.new()
		ring.inner_radius = r
		ring.outer_radius = r + 0.04
		part(self,ring,Color("307582"),Vector3.ZERO,Vector3.ONE,true)
	var shell := SphereMesh.new()
	shell.radial_segments = 8
	shell.rings = 4
	dots = batch(shell, Color("f53c62"))
	var pulse := SphereMesh.new()
	pulse.radius = 0.14
	pulse.height = 0.28
	pulses = batch(pulse,Color("55ffee"))
	stars = batch(PrismMesh.new(),Color("ffbf3d"))
	if not ARENA:
		gems.assign([Vector2(0,3),Vector2(-8,0),Vector2(-13,-5),Vector2(-2,-7),Vector2(10,-5),Vector2(14,2),Vector2(7,6)])
		for i in 9:
			enemies.append(Vector2(-16 + i*4,0))
	sync_view()

func snapshot() -> Dictionary:
	return Studio.snapshot(pos)

func sync_view() -> void:
	pilot.position = point(pos)
	pilot.rotation.z = -Studio.motion().x * 0.3
	$Camera.position = Vector3(0,28,0.01) if ARENA else point(pos)+Vector3(0,5.4,8.5)
	$Camera.look_at(Vector3.ZERO if ARENA else point(pos)+Vector3(0,-1,-4))
	dots.visible_instance_count = enemies.size()
	pulses.visible_instance_count = shots.size()
	stars.visible_instance_count = gems.size()
	for i in enemies.size():
		dots.set_instance_transform(i,Transform3D(Basis.IDENTITY,point(enemies[i])))
	for i in shots.size():
		pulses.set_instance_transform(i,Transform3D(Basis.IDENTITY,point(Vector2(shots[i].x,shots[i].y))))
	for i in gems.size():
		stars.set_instance_transform(i,Transform3D(Basis(Vector3.UP,Studio.elapsed),point(gems[i])))

func _input(e: InputEvent) -> void:
	if Studio.phase == "draft" and e is InputEventKey and e.pressed and not e.echo:
		match e.keycode:
			KEY_1: delay *= 0.75
			KEY_2: Studio.hp += 2
			KEY_3: speed += 2
			_: return
		Studio.phase = "playing"
		Studio.cue(1.8)

func _physics_process(dt: float) -> void:
	var text := "星环防线　WASD · 空格冲刺 · 自动射击　目标 32　能量 %d/6" % xp
	if not ARENA:
		var nearest := Vector2(100,100)
		for g in gems:
			if pos.distance_to(g) < pos.distance_to(nearest):
				nearest = g
		var bearing := "→↘↓↙←↖↑↗"[posmod(roundi((nearest-pos).angle()*4/PI),8)]
		text = "浮岛信标　WASD · 空格射击　收集 7 枚 %s　%ds" % [bearing,ceili(60-Studio.elapsed)]
	if not Studio.tick(dt,text):
		return
	shield -= dt
	dash -= dt
	cooldown -= dt
	wave -= dt
	var trigger := Input.is_action_just_pressed("ui_accept")
	if ARENA and dash <= 0 and trigger:
		dash = 1.2
		shield = 0.24
		Studio.cue(1.25)
	pos += Studio.motion() * dt * (32.0 if dash > 1.04 else speed)
	pos = pos.clamp(Vector2(-19,-9),Vector2(19,9))
	if ARENA and wave <= 0 and enemies.size() < 128:
		var edge := Vector2.from_angle(index*2.4)
		enemies.append(edge * Vector2(19,9) / maxf(absf(edge.x),absf(edge.y)))
		index += 1
		wave = maxf(0.22,0.56 - Studio.elapsed * 0.012)
	var nearest_foe := Vector2(100,100)
	for i in range(enemies.size()-1,-1,-1):
		if ARENA:
			enemies[i] = enemies[i].move_toward(pos, dt * minf(6,2.5+Studio.elapsed*0.12))
		else:
			enemies[i].y = sin(enemies[i].x + Studio.elapsed*1.25)*6
		if shield <= 0 and enemies[i].distance_to(pos) < 1:
			Studio.hp -= 1
			Studio.cue(0.28,true)
			shield = 1
			enemies.remove_at(i)
		elif enemies[i].distance_to(pos) < nearest_foe.distance_to(pos):
			nearest_foe = enemies[i]
	if cooldown <= 0 and (nearest_foe.x < 50 if ARENA else trigger):
		var aim := pos.direction_to(nearest_foe) if ARENA else Vector2.UP
		shots.append(Vector4(pos.x,pos.y,aim.x,aim.y))
		cooldown = delay if ARENA else 0.2
		Studio.cue(0.65)
	advance_shots(dt)
	for i in range(gems.size()-1,-1,-1):
		if gems[i].distance_to(pos) < 1.25:
			gems.remove_at(i)
			Studio.cue(1.7)
			if ARENA:
				xp += 1
				if xp == 6:
					xp = 0
					Studio.phase = "draft"
					break
			else:
				Studio.score += 1
		elif ARENA and gems[i].distance_to(pos) < 5:
			gems[i] = gems[i].move_toward(pos,dt*15)
	if Studio.score >= (32 if ARENA else 7):
		Studio.phase = "won"
	elif not ARENA and Studio.elapsed >= 60:
		Studio.phase = "lost"
	sync_view()

## 倒序移除命中对象，避免相邻子弹被跳过。
func advance_shots(dt: float) -> void:
	for i in range(shots.size()-1,-1,-1):
		var s := shots[i]
		var at := Vector2(s.x,s.y) + Vector2(s.z,s.w) * dt * 26.0
		if absf(at.x)>21 or absf(at.y)>12:
			shots.remove_at(i)
			continue
		shots[i] = Vector4(at.x,at.y,s.z,s.w)
		for j in enemies.size():
			if enemies[j].distance_to(at) < 0.9:
				if ARENA:
					gems.append(enemies[j])
					Studio.score += 1
				enemies.remove_at(j)
				shots.remove_at(i)
				Studio.cue(0.45,true)
				break
