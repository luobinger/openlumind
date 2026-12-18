import {axis, cue, pressed, state as p} from './studio'
export const name='月潮灯塔', help='A/D 横移 · 空格跳跃 · 收集全部月石，避开巡逻机'
export const arena=false
export const ledges=[[105,438,210],[291,356,132],[465,285,125],[650,358,177],[839,266,147],[653,183,155],[437,131,136],[246,180,120]]
export const gems=ledges.slice(1).map(([x,y])=>({live:true,x,y:y-30}))
export const shots:{live:boolean,x:number,y:number}[]=[]
export const enemies=[{live:true,x:580,y:338},{live:true,x:650,y:163}]
export const info=()=>`月石 ${p.score}/${gems.length}`
p.x=70; p.y=420
let vy=0, grace=.1, buffer=0, shield=0
/** 从上方穿越台面时落地，允许在边缘晚跳和落地前短暂缓存按键。 */
export function step(dt:number){
  grace-=dt; buffer-=dt; shield-=dt
  if(pressed('Space')||pressed('ArrowUp')||pressed('KeyW')) buffer=.13
  if(grace>0 && buffer>0){vy=-535;grace=buffer=0;cue(365)}
  p.x=Math.min(942,Math.max(18,p.x+axis().x*292*dt))
  const feet=p.y+18
  vy+=dt*1180; p.y+=vy*dt
  for(const [x,y,w] of ledges) if(Math.abs(p.x-x)<w*.5+9 && feet<=y && p.y+18>=y && vy>=0){
    p.y=y-18;vy=0;grace=.1
  }
  enemies.forEach((e,i)=>e.x=650+55*Math.sin(i*3+p.time*2))
  if(p.y>565 || (shield<=0 && enemies.some(e=>Math.hypot(e.x-p.x,e.y-p.y)<23))){
    p.hp--; p.x=70;p.y=420;vy=0;shield=1;cue(88,true)
  }
  for(const g of gems) if(g.live && Math.hypot(g.x-p.x,g.y-p.y)<30){g.live=false; p.score++;cue(650)}
  if(p.score===gems.length) p.scene='won'
}
