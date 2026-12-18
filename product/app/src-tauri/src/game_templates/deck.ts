import {active, cue, frame, init, stage, state as p, pressed} from './studio'
init('深海回声','1–4 或点击出牌 · 空格结束回合 · 击败三位守卫')
const cards=[
  {name:'潮刃',cost:1,damage:6,block:0,gain:0},
  {name:'贝甲',cost:1,damage:0,block:7,gain:0},
  {name:'漩涡',cost:2,damage:15,block:0,gain:0},
  {name:'暗流',cost:1,damage:5,block:3,gain:0},
  {name:'鲸歌',cost:1,damage:0,block:3,gain:3},
  {name:'海啸',cost:3,damage:26,block:0,gain:0},
]
const bosses=['礁石守卫','深海猎手','沉船领主']
const deck=[0,0,0,0,1,1,1,2]
let hand:number[]=[], draw:number[]=[], discard:number[]=[]
let life=24, turn=0, energy=3, block=0, reward=false
p.hp=32
const intent=()=>5+2*p.level+3*(turn%3)
const info=()=>`护甲 ${block}　潮能 ${energy}/3　牌库 ${draw.length}　弃牌 ${discard.length}`
stage.style.background='radial-gradient(ellipse at 40% 15%,#205675,#102646 45%,#060d20)'

/** 每轮只洗弃牌，当前手牌不可被重复抽到。 */
function deal(){
  discard.push(...hand); hand=[]; energy=3; block=0
  while(hand.length<4){
    if(!draw.length){
      draw=discard; discard=[]
      for(let i=draw.length-1;i>0;i--){
        const j=Math.floor(Math.random()*(i+1)); [draw[i],draw[j]]=[draw[j],draw[i]]
      }
    }
    hand.push(draw.pop()!)
  }
}

function play(i:number){
  if(!active() || i>=hand.length || i<0)return
  const id=hand[i], c=cards[id]
  if(reward){
    deck.push(id); p.level++; turn=0; life=14+10*p.level; reward=false
    hand=[]; draw=[]; discard=[...deck]; deal(); cue(710)
  } else {
    if(c.cost>energy) return
    energy-=c.cost; block+=c.block; p.hp=Math.min(32,p.hp+c.gain)
    life=Math.max(0,life-c.damage); discard.push(...hand.splice(i,1))
    p.score++;cue(c.damage?255:430, c.damage>10)
    if(life===0){
      if(p.level===3) p.scene='won'
      else {reward=true;hand=[3,4,5]}
    }
  }
  render()
}
function endTurn(){
  if(!active()||reward)return
  const damage=Math.max(0,intent()-block)
  p.hp=Math.max(0,p.hp-damage); turn++;cue(95,damage>0)
  if(!p.hp) p.scene='lost'
  else deal()
  render()
}

function render(){
  const headline=reward?'选择一张牌加入牌组':`${bosses[p.level-1]} · HP ${life} · 下回合攻击 ${intent()}`
  stage.innerHTML=`<section style="text-align:center">
    <svg width="140" height="100" viewBox="0 0 140 100"><path fill="#177c90" d="M5 15L53 30Q70 -5 87 30L135 15Q119 85 70 91Q21 85 5 15Z"/>
    <path fill="#122445" d="M19 30L70 54 121 30 99 63 70 81 41 63Z"/>
    <path fill="#ffd48b" d="M34 43L62 56 54 61ZM106 43L78 56 86 61Z"/></svg>
    <h2>${headline}</h2><div style="display:flex;gap:1vw;justify-content:center;margin:4vh 0"></div></section>`
  hand.forEach((id,i)=>{
    const c=cards[id], button=document.createElement('button')
    button.style.cssText=`padding:1em .3em;width:min(22vw,10em);line-height:2.2;rotate:${(i-(hand.length-1)/2)*4}deg`
    button.innerHTML=`${i+1} · ${c.cost} 潮能<br><b>${c.name}</b><br>攻击 ${c.damage}<br>护甲 ${c.block}${c.gain?`　治疗 ${c.gain}`:''}`
    button.disabled=!reward&&c.cost>energy;button.onclick=()=>play(i)
    stage.querySelector('div')!.append(button)
  })
  if(!reward){
    const next=document.createElement('button');next.textContent='结束回合';next.onclick=endTurn
    stage.querySelector('section')!.append(next)
  }
}

discard=[...deck]; deal(); render()
let last=performance.now()
function tick(now:number){
  frame((now-last)/1000,()=>{
    for(let i=0;i<4;i++) if(pressed('Digit'+(i+1)))play(i)
    if(pressed('Space'))endTurn()
  },info)
  last=now;requestAnimationFrame(tick)
}
requestAnimationFrame(tick)
