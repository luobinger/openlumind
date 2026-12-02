# SketchUp Ruby for modeling

Every snippet runs through the bridge's `/run`. The full reference is https://ruby.sketchup.com. When unsure what a class can do, ask SketchUp itself: `Sketchup::Face.instance_methods(false).sort`.

## Units and axes
SketchUp keeps every length in **inches**. Write sizes with the unit helpers and they are converted for you: `3600.mm`, `2.7.m`, `45.cm`. Read lengths back with `.to_mm` / `.to_m`. Areas come back in square inches (`face.area * 0.00064516` is m²). Angles are radians: `90.degrees`.
Points are `[x, y, z]` arrays or `Geom::Point3d.new(x, y, z)`. X is red, Y is green, Z (blue) is up. `ORIGIN`, `X_AXIS`, `Y_AXIS`, `Z_AXIS` are predefined.

## One group per object
Loose geometry at the top level sticks to whatever it touches: a wall drawn against a floor merges with it and splits its edges, and moving one drags the other. Build every object inside its own group (or a component, below):

```ruby
def box(parent, name, x, y, z, w, d, h)
  g = parent.add_group
  g.name = name
  f = g.entities.add_face([x, y, z], [x + w, y, z], [x + w, y + d, z], [x, y + d, z])
  f.reverse! if f.normal.z < 0   # a horizontal face often comes out facing down; push/pull follows the normal
  f.pushpull(h)
  g
end
slab = box(ents, "Slab", 0, 0, 0, 12000.mm, 8000.mm, 200.mm)
wall = box(ents, "Wall south", 0, 0, 200.mm, 12000.mm, 240.mm, 2800.mm)
```
`box` stays defined for the next calls. Group names are what the user sees in the Outliner: name things the way an architect would.

## Faces and push/pull
- `add_face(points)` needs three or more points on one plane, in order around the outline, without repeats. It returns the face, or nil when the points enclose no area.
- `face.pushpull(distance)` moves along the face's `normal`: positive goes the way it faces. Faces drawn flat (especially on the ground, z = 0) often come out facing down; `face.reverse! if face.normal.z < 0` first, as in `box`. For a vertical face, read `face.normal` and choose the sign.
- After push/pull or an erase, faces you were holding can be replaced: find them again rather than reusing old references (`g.entities.grep(Sketchup::Face).max_by { |f| f.bounds.center.z }` is the top face).
- Openings (doors, windows): inside the wall's group, draw the opening outline on the wall face (`add_face` with the four corners on that face splits it), then push/pull that inner face by minus the wall thickness: it goes through and leaves a hole. Check with `/look`.
- Circles and arcs: `edges = g.entities.add_circle(center, Z_AXIS, 300.mm, 48)` then `g.entities.add_face(edges)`; `add_arc(center, X_AXIS, Z_AXIS, radius, 0, 90.degrees, 12)`.
- Mouldings, handrails, pipes: a profile face plus a path, `profile.followme(path_edges)`.
- Curved surfaces read smooth when their edges are softened: `edge.soft = true; edge.smooth = true`.
- Very large geometry (thousands of faces): newer SketchUp has `g.entities.build { |b| b.add_face(...) }`, much faster; check `g.entities.respond_to?(:build)`.

## Components for repeats
Ten identical windows are one definition placed ten times; changing the definition changes all of them, and the file stays small:

```ruby
win = model.definitions["Window 1200x1500"] || model.definitions.add("Window 1200x1500")
if win.entities.length.zero?
  box(win.entities, "Frame", 0, 0, 0, 1200.mm, 80.mm, 1500.mm)
end
[1000, 4000, 7000].each do |x|
  ents.add_instance(win, Geom::Transformation.new([x.mm, 0, 1100.mm]))
end
```
Transformations: `Geom::Transformation.new(point)` moves, `Geom::Transformation.rotation(point, axis, angle)`, `Geom::Transformation.scaling(point, factor)`; combine with `*` (the right-hand one applies first). Move a group or instance you already have: `g.transform!(Geom::Transformation.new([0, 500.mm, 0]))`.

## Materials and tags
```ruby
brick = model.materials["Brick"] || model.materials.add("Brick")
brick.color = Sketchup::Color.new(170, 74, 68)
wall.material = brick                      # paints every face inside the group that has no material of its own
glass = model.materials["Glass"] || model.materials.add("Glass")
glass.color = Sketchup::Color.new(180, 210, 230)
glass.alpha = 0.35
oak = model.materials["Oak"] || model.materials.add("Oak")
oak.texture = "/abs/textures/oak.jpg"      # an image file; then set its real-world size
oak.texture.size = [600.mm, 600.mm]
```
Tags (the API still calls them layers): `walls = model.layers["Walls"] || model.layers.add("Walls")`, then `wall.layer = walls`; hide with `walls.visible = false`. Tag the groups, keep the faces inside untagged, the way SketchUp users expect.

## Camera, scenes, shadows
```ruby
view = model.active_view
view.camera = Sketchup::Camera.new([20.m, -15.m, 12.m], [6.m, 4.m, 1.m], Z_AXIS)
view.zoom_extents                          # or frame everything without choosing the eye yourself
model.pages.add("Street view")             # a scene remembers the current camera
model.shadow_info.keys                     # read the option names before setting any
```
Changing the camera changes what the user sees; `/look` puts it back for you, your own camera code does not.

## Reading what is there
```ruby
model.entities.grep(Sketchup::Group).map { |g| [g.name, [g.bounds.width, g.bounds.height, g.bounds.depth].map { |v| v.to_mm.round }] }
model.definitions.reject(&:group?).map { |d| [d.name, d.instances.size] }
sel.to_a
```
`bounds.width` is the X size, `height` Y, `depth` Z. `/summary` gives the usual overview in one call.

## Saving and exporting
- New file: `model.save("/abs/project/house.skp")`; the file the user opened: `model.save`. Send with `?undo=0`.
- Other formats: `model.export("/abs/project/house.dae")`; the extension picks the format. Which formats exist depends on the version and edition: check the return value (true) and that the file is there.
- An image of the model: `/look` with `"views": "current"` and the size you need.
- Another file: `Sketchup.open_file("/abs/x.skp")` with `?undo=0`. On a Mac it opens in a new window; `/ping` then reports the model the bridge now sees.

## When a step fails
- `ArgumentError` about points not planar or duplicate points: the outline is wrong; print the points you built.
- `nil` from `add_face`: the points enclose no area (all on a line, or the outline crosses itself).
- `TypeError: reference to deleted ...`: you are holding an entity that push/pull or erase replaced; find it again.
- The bridge rolled the whole step back, so sending the fixed step again does not double anything.
