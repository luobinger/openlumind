import * as T from 'three'
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js'
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js'
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js'
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js'
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js'
import {axis, init, stage, state as p, frame} from './studio'
import {name, help, info, arena, shots, enemies, gems, step} from './rules'

init(name,help)
const scene=new T.Scene(), camera=new T.PerspectiveCamera(55,1,.1,180)
const renderer=new T.WebGLRenderer({antialias:true})
renderer.toneMapping=T.ACESFilmicToneMapping
renderer.shadowMap.enabled=true
renderer.setPixelRatio(Math.min(1.5,devicePixelRatio))
stage.append(renderer.domElement)
scene.background=new T.Color(0x192e56)
scene.fog=new T.FogExp2(0x53769d,.022)
const env=new T.PMREMGenerator(renderer)
scene.environment=env.fromScene(new RoomEnvironment()).texture
env.dispose()
const sun=new T.DirectionalLight(0xffda9c,3), rim=new T.DirectionalLight(0x85bdff,2)
sun.position.set(9,16,6); sun.castShadow=true
Object.assign(sun.shadow.camera,{left:-24,right:24,top:24,bottom:-24})
sun.shadow.camera.updateProjectionMatrix()
sun.shadow.mapSize.set(1024,1024); sun.shadow.bias=-.0005
rim.position.set(-8,7,-11)
scene.add(sun,rim,new T.HemisphereLight(0xabc9ff,0x392a46,.65))
const composer=new EffectComposer(renderer)
composer.addPass(new RenderPass(scene,camera))
composer.addPass(new UnrealBloomPass(new T.Vector2(512,512),.38,.4,.94))
composer.addPass(new OutputPass())

const player=new T.Group()
scene.add(player)
const alloy=(color:number,glow=0)=>new T.MeshStandardMaterial({color,metalness:.42,roughness:.4,emissive:glow,emissiveIntensity:2})
const fuselage=alloy(0x9ef3e7), canopy=alloy(0x123953), jet=alloy(0x64fff4,0x28fff0)
function hull(material:T.Material,x:number,y:number,z:number,w:number,h:number,l:number){
  const part=new T.Mesh(new T.ConeGeometry(1,2,6),material)
  part.rotation.x=-Math.PI/2; part.scale.set(w,l,h); part.position.set(x,y,z)
  part.castShadow=true;player.add(part)
}
hull(fuselage,0,0,0,.35,.25,.95);hull(canopy,0,.2,-.1,.21,.14,.5)
for(const side of [-1,1]){
  hull(fuselage,.45*side,0,.15,.5,.09,.52)
  hull(jet,.54*side,0,.74,.11,.11,-.24)
}
const deck=new T.Mesh(new T.CylinderGeometry(27,25,1,48),alloy(0x163d57))
deck.position.y=-.5;deck.receiveShadow=true;scene.add(deck)
for(const r of [5,9,14,19,24]){
  const lane=new T.Mesh(new T.RingGeometry(r,r+.045,80),alloy(0x3393ad,0x0f526a))
  lane.rotation.x=-Math.PI/2;lane.position.y=.01;scene.add(lane)
}
const rock=new T.DodecahedronGeometry(1), basalt=alloy(0x384b70)
for(let i=0;i<86;i++){
  const column=new T.Mesh(rock,basalt), a=i*2.4, r=28+i%11
  column.position.set(Math.sin(a)*r,-1,Math.cos(a)*r)
  column.scale.set(2,2+i%9,2);scene.add(column)
}

/** 物理坐标和绘制索引分离，存活的弹体每帧只发起一次绘制。 */
function batch(list:{x:number,y:number,live:boolean}[],shape:T.BufferGeometry,material:T.Material){
  const instances=new T.InstancedMesh(shape,material,list.length), pose=new T.Object3D()
  instances.frustumCulled=false;instances.castShadow=true;scene.add(instances)
  return ()=>{
    let n=0
    for(const body of list) if(body.live){
      pose.position.set((body.x-480)/24,.94,(body.y-270)/24)
      pose.rotation.set(0,p.time*2,0);pose.updateMatrix();instances.setMatrixAt(n++,pose.matrix)
    }
    instances.count=n;instances.instanceMatrix.needsUpdate=true
  }
}
const draw=[batch(shots,new T.SphereGeometry(.14,8,6),jet),
  batch(enemies,new T.IcosahedronGeometry(.53),alloy(0xfc4564,0xc31632)),
  batch(gems,new T.OctahedronGeometry(.39),alloy(0xffc324,0xf18a12))]
function resize(){
  camera.aspect=innerWidth/innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(innerWidth,innerHeight);composer.setSize(innerWidth,innerHeight)
  if(arena){
    camera.position.set(0,Math.max(28,43/camera.aspect),.01)
    camera.lookAt(0,0,0)
  }
}
resize();addEventListener('resize',resize)
let last=performance.now()
renderer.setAnimationLoop(now=>{
  frame((now-last)/1000,step,info);last=now
  player.position.set((p.x-480)/24,1+Math.sin(p.time*3)*.08,(p.y-270)/24)
  player.rotation.z=-axis().x*.32
  if(!arena){
    const {x,z}=player.position
    camera.position.set(x,6.4,z+8.5);camera.lookAt(x,0,z-4)
  }
  for(const sync of draw) sync()
  composer.render()
})
