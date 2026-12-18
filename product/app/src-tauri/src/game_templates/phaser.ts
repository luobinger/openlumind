import Phaser from 'phaser'
import {axis, frame, init, stage, state as p} from './studio'
import {name, help, info, arena, ledges, enemies, shots, gems, step} from './rules'

// 独立矢量纹理在加载阶段栅格化，低分辨率下仍能辨认朝向和危险区域。
const sprites={
  ship:`<path fill="#eaffff" d="M32 2 62 53 43 47 32 60 21 47 2 53Z"/><path fill="#18d7cf" d="M32 2V60L21 47 2 53Z"/><path fill="#123554" d="M32 17 42 44 32 39 22 44Z"/><path fill="#ffb455" d="M9 53 20 50 16 63ZM55 53 44 50 48 63Z"/>`,
  foe:`<path fill="#fc5571" d="M4 8 20 21 32 12 44 21 60 8 55 47 32 60 9 47Z"/><path fill="#9d254f" d="M9 47 32 32 55 47 32 60Z"/><path fill="#ffc2a7" d="M13 26 28 33 25 40 15 37ZM51 26 36 33 39 40 49 37Z"/>`,
  gem:`<path fill="#eca948" d="M32 1 54 28 32 63 10 28Z"/><path fill="#fff3b7" d="M32 1 40 28 10 28Z"/><path fill="#ffdb59" d="M40 28 54 28 32 63Z"/>`,
  shot:`<circle fill="#54ffee" cx="32" cy="32" r="28"/><circle fill="white" cx="32" cy="32" r="17"/>`,
  shelf:`<path fill="#624d92" d="M0 0H64V20L52 34 48 25 32 64 12 30 4 42 0 16Z"/><path fill="#345387" d="M4 12H58L32 57 17 23Z"/><path fill="#54b6bc" d="M0 0H64V20L50 13 45 19 10 9 0 20Z"/><path fill="#b8f6df" d="M0 0H64V7H0Z"/>`
}

class World extends Phaser.Scene {
  draw: Array<()=>void>=[]
  preload(){
    for(const [key,art] of Object.entries(sprites)){
      const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">${art}</svg>`
      this.load.image(key,'data:image/svg+xml;base64,'+btoa(svg))
    }
  }
  create(){
    init(name,help)
    for(let i=1;i<=90;i++){
      const star=this.add.image(i*153%960,i*i*19%540,'shot').setDisplaySize(i%3+1,i%3+1).setAlpha(.6)
      this.draw.push(()=>star.x=(1000+i*153-p.x*(i%2?.1:.035))%960)
    }
    if(!arena){
      this.add.image(794,153,'shot').setDisplaySize(194,194).setAlpha(.2)
      for(let i=0;i<24;i++){
        const island=this.add.image(i*45,520+Math.sin(i)*27,'shelf').setAngle(180).setDisplaySize(235,100+i%6*39).setAlpha(.23)
        this.draw.push(()=>island.x=i*45-p.x*.08)
      }
    }
    for(const [x,y,w] of ledges) this.add.image(x,y,'shelf').setOrigin(.5,0).setDisplaySize(w,48)
    const pilot=this.add.image(p.x,p.y,'ship').setDisplaySize(38,38)
    this.draw.push(()=>pilot.setPosition(p.x,p.y).setAngle(axis().x*18))
    const pool=(list:{x:number,y:number,live:boolean}[],key:string,size:number)=>{
      for(const obj of list){
        const sprite=this.add.image(0,0,key).setDisplaySize(size,size)
        this.draw.push(()=>sprite.setVisible(obj.live).setPosition(obj.x,obj.y))
      }
    }
    pool(enemies,'foe',34);pool(gems,'gem',22);pool(shots,'shot',11)
  }
  update(_time:number,delta:number){
    frame(delta/1000,step,info)
    for(const sync of this.draw) sync()
  }
}
new Phaser.Game({type:Phaser.AUTO,parent:stage,width:960,height:540,backgroundColor:'#15294e',
  scale:{mode:Phaser.Scale.FIT,autoCenter:Phaser.Scale.CENTER_BOTH},scene:[World]})
