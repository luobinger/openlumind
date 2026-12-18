import { axis, state as p, mods, cue, pressed } from './studio'
export const name='星环防线', help='WASD 移动 · 空格冲刺 · 自动瞄准 · 击退 32 架敌机'
export const arena=true
export const ledges:number[][]=[]
p.x=480; p.y=270
export const enemies = Array.from({length:128},()=>({x:0,y:0,live:false}))
export const shots = Array.from({length:32},()=>({x:0,y:0,dx:0,dy:0,live:false}))
export const gems = Array.from({length:48},()=>({x:0,y:0,live:false}))
let wave=0, cooldown=0, dash=0, shield=0, count=0, xp=0
export const info=()=>`击破 ${p.score}/32　LV ${p.level}　能量 ${xp}/6　${dash>0?'冷却':'冲刺就绪'}`

/** 敌机从四周轮流进入，拾取能量后升级，冲刺时免疫接触伤害。 */
export function step(dt:number){
  wave-=dt; cooldown-=dt; dash-=dt; shield-=dt
  const move=axis()
  if (pressed('Space') && dash<=0) {dash=1.2; shield=.24; cue(420)}
  const speed = dt * (dash>1.04?780:mods.speed) / Math.max(1,Math.hypot(move.x,move.y))
  p.x=Math.max(22,Math.min(938,p.x+move.x*speed))
  p.y=Math.max(62,Math.min(478,p.y+move.y*speed))
  if (wave<=0) {
    const foe=enemies.find(e=>!e.live)
    if(foe){
      const a=count++*2.4, radius=1/Math.max(Math.abs(Math.cos(a)),Math.abs(Math.sin(a)))
      Object.assign(foe,{live:true,x:480+460*radius*Math.cos(a),y:270+215*radius*Math.sin(a)})
      wave=Math.max(.22,.56-p.time*.012)
    }
  }
  let nearest=Infinity, aimX=0, aimY=0
  for(const e of enemies) if(e.live){
    const dx=e.x-p.x, dy=e.y-p.y, dist=Math.max(.01,Math.hypot(dx,dy))
    if(dist<24 && shield<=0){p.hp--;e.live=false;shield=1;cue(82,true);continue}
    if(dist<nearest){nearest=dist;aimX=dx/dist;aimY=dy/dist}
    const travel=dt*(60+Math.min(90,p.time*3))/dist
    e.x-=dx*travel; e.y-=dy*travel
  }
  if(cooldown<=0 && nearest<Infinity){
    const s=shots.find(s=>!s.live)
    if(s){Object.assign(s,{live:true,x:p.x,y:p.y,dx:aimX*640,dy:aimY*640});cooldown=mods.interval;cue(248)}
  }
  for(const s of shots) if(s.live){
    s.x+=s.dx*dt;s.y+=s.dy*dt
    if(s.x<0||s.x>960||s.y<0||s.y>540) s.live=false
    for(const e of enemies) if(e.live && Math.hypot(e.x-s.x,e.y-s.y)<21){
      e.live=s.live=false; p.score++; cue(130,true)
      const g=gems.find(g=>!g.live)
      if(g) Object.assign(g,{live:true,x:e.x,y:e.y})
      break
    }
  }
  for(const g of gems) if(g.live){
    const d=Math.hypot(p.x-g.x,p.y-g.y)
    if(d<26){
      g.live=false;cue(590)
      if(++xp>=6){xp=0;p.scene='draft';break}
    }else if(d<120){g.x+=(p.x-g.x)*dt*8;g.y+=(p.y-g.y)*dt*8}
  }
  if(p.score>=32) p.scene='won'
}
