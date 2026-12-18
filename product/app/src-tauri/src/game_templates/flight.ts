import {axis, cue, pressed, state as p} from './studio'
export const name='浮岛信标', help='WASD 飞行 · 空格脉冲 · 在 60 秒内收集 7 枚信标'
export const arena=false
p.x=480; p.y=420
export const shots=Array.from({length:10},()=>({live:false,x:0,y:0}))
export const gems=[[480,350],[280,275],[170,155],[440,98],[720,140],[810,312],[643,403]].map(([x,y])=>({x,y,live:true}))
export const enemies=Array.from({length:9},(_,i)=>({live:true,x:100+i*95,y:160}))
export const info=()=>{
  const d=(g:typeof gems[number])=>Math.hypot(g.x-p.x,g.y-p.y)
  const target=gems.filter(g=>g.live).sort((a,b)=>d(a)-d(b))[0]
  const bearing=target?'→↘↓↙←↖↑↗'[(8+Math.round(Math.atan2(target.y-p.y,target.x-p.x)*4/Math.PI))%8]:''
  return `信标 ${p.score}/7 ${bearing}　${Math.ceil(60-p.time)} 秒`
}
let shield=0, reload=0
/** 世界坐标向前递减。镜头在飞船后方，离玩家最近的未拾取目标显示于 HUD。 */
export function step(dt:number){
  const {x,y}=axis(), distance=dt*185/Math.max(1,Math.hypot(x,y))
  p.x=Math.min(914,Math.max(46,p.x+x*distance))
  p.y=Math.min(480,Math.max(60,p.y+y*distance))
  shield-=dt; reload-=dt
  if (pressed('Space') && reload<=0){
    const shot=shots.find(s=>!s.live)
    if(shot){Object.assign(shot,{x:p.x,y:p.y,live:true});reload=.22;cue(200)}
  }
  for(const s of shots) if(s.live){s.y-=dt*550; s.live=s.y>0}
  enemies.forEach((e,i)=>{
    if(!e.live) return
    e.y=250+135*Math.sin(i+p.time*1.25)
    for(const s of shots) if(s.live && Math.hypot(s.x-e.x,s.y-e.y)<26){s.live=e.live=false;cue(130,true);return}
    if(shield<=0 && Math.hypot(p.x-e.x,p.y-e.y)<23){p.hp--; shield=1.2; cue(80,true)}
  })
  for(const g of gems) if(g.live && Math.hypot(g.x-p.x,g.y-p.y)<34){g.live=false; p.score++; cue(720)}
  if(p.score===7) p.scene='won'
  else if(p.time>=60) p.scene='lost'
}
