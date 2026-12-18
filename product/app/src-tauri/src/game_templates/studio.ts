import './style.css'

export const stage = document.querySelector('main')!
const notice = document.querySelector('aside')!
const score = document.querySelector('output')!
const keys = new Set<string>()
const inputs = new Set<string>()
let audio: AudioContext | undefined
let muted = false, paused = false, freeze = 0, fps = 0
export const state = {scene:'playing', hp:4, score:0, x:0, y:0, time:0, level:1}
export const down = (...codes:string[]) => codes.some(code => keys.has(code))
export const pressed = (code:string) => inputs.delete(code)
export const axis = () => ({
  x: Number(down('ArrowRight','KeyD')) - Number(down('ArrowLeft','KeyA')),
  y: Number(down('ArrowDown','KeyS')) - Number(down('ArrowUp','KeyW')),
})

/** 浏览器需要先有手势才能启动声音。 */
function unlock() {
  if (!window.AudioContext) return
  audio ??= new AudioContext()
  if (audio.state === 'suspended') void audio.resume()
}
addEventListener('pointerdown', unlock)
addEventListener('keydown', e => {
  if (e.repeat) return
  unlock()
  if (e.code === 'KeyR') location.reload()
  if (e.code === 'KeyM') muted = !muted
  if (e.code === 'Escape') paused = !paused
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
  keys.add(e.code)
  if (!paused) inputs.add(e.code)
})
addEventListener('keyup', e => keys.delete(e.code))
addEventListener('blur', () => {keys.clear(); inputs.clear()})

/** 主音与短泛音用同一包络，避免多次击中时叠加过响。 */
export function cue(hz:number, heavy=false) {
  if (heavy) {
    freeze = .045
    stage.classList.remove('impact')
    void stage.offsetWidth
    stage.classList.add('impact')
  }
  if (!audio || muted) return
  for (const ratio of [1, 1.5]) {
    const osc = audio.createOscillator(), env = audio.createGain(), now = audio.currentTime
    osc.type='triangle'
    osc.frequency.setValueAtTime(hz * ratio * (.95 + Math.random()*.1), now)
    osc.frequency.exponentialRampToValueAtTime(hz * (heavy ? .35 : 1.6), now+.14)
    env.gain.setValueAtTime(.08 / ratio, now)
    env.gain.exponentialRampToValueAtTime(.0001,now+.24)
    osc.connect(env).connect(audio.destination)
    osc.start(); osc.stop(now+.25)
  }
}

export function init(name:string, help:string) {
  document.querySelector('b')!.textContent = name
  document.querySelector('span')!.textContent = help
  // 自动试玩用 victory 判断胜利，直接暴露 won 会让它等到超时。
  const scenes: Record<string,string> = {won:'victory', lost:'gameover', draft:'upgrade'}
  if (import.meta.env.DEV) Object.assign(window, {__game:{snapshot:()=>({
    ...state, scene:paused?'paused':(scenes[state.scene] ?? state.scene), fps: Math.round(fps), muted, engine:'{{ENGINE}}'
  })}})
}

export function active(){return !paused && state.scene === 'playing'}

/** 限制切回后台标签页时的步长，避免跨越平台和碰撞体。 */
export function frame(dt:number, step:(dt:number)=>void, info:()=>string) {
  fps += (1/Math.max(.001,dt)-fps)*.1
  dt = Math.min(.033,dt)
  freeze -= dt
  if (active() && freeze <= 0) {state.time += dt; step(dt)}
  if (!paused && state.scene === 'draft') {
    for (let i=1; i<=3; i++) if (pressed('Digit'+i)) {
      state.level++; state.scene='playing'; upgrade(i); cue(670); break
    }
  }
  if (freeze<=0) inputs.clear()
  if (state.hp <= 0) state.scene='lost'
  const message = paused?'暂停 · Esc 继续':state.scene==='playing'?'':state.scene==='draft'?
    '选择升级\n1 急速射击　2 加固护盾　3 引擎超频':(state.scene==='won'?'胜利':'挑战失败')+' · R 重开'
  notice.hidden = !message
  if (notice.textContent!==message) notice.textContent=message
  const summary = `${muted?'静音　':''}HP ${state.hp}　${info()}`
  if (score.textContent!==summary) score.textContent=summary
}

export const mods = { interval:.49, speed:230 }
function upgrade(i:number){
  if(i===1) mods.interval *= .75
  if(i===2) state.hp += 2
  if(i===3) mods.speed += 60
}
