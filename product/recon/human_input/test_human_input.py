import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import human_input as H

def test_move_steps():
    assert H.move_steps(0.0) == 6
    assert H.move_steps(5.0) == 6
    assert 6 <= H.move_steps(120.0) <= 48
    assert H.move_steps(100000.0) == 48
    assert H.move_steps(50.0) <= H.move_steps(500.0)

def test_ease_path_lands_and_finite():
    frm=(100.0,100.0); to=(700.0,420.0)
    p=H.ease_path(frm,to,12345)
    assert len(p)==H.move_steps(math.hypot(600,320))
    assert abs(p[-1][0]-to[0])<1e-9 and abs(p[-1][1]-to[1])<1e-9
    assert p[0]!=frm
    assert all(math.isfinite(x) and math.isfinite(y) for x,y in p)

def test_ease_path_arcs_bounded():
    p=H.ease_path((0.0,0.0),(400.0,0.0),999)
    mid=p[len(p)//2]
    assert abs(mid[1])>1.0
    assert all(abs(y)<45.0 for _,y in p)
    assert abs(p[-1][0]-400.0)<1e-9

def test_deterministic_seed():
    a=H.ease_path((3.0,4.0),(200.0,90.0),42); b=H.ease_path((3.0,4.0),(200.0,90.0),42)
    assert a==b
    assert a!=H.ease_path((3.0,4.0),(200.0,90.0),43)

def test_keystroke_bounds_deterministic():
    text="hello, world!\nnext line 中文，标点。done"
    d=H.keystroke_delays(text,7)
    assert len(d)==len(text)
    assert all(30<=x<=900 for x in d)
    assert H.keystroke_delays(text,7)==d
    assert H.keystroke_delays(text,8)!=d

def test_space_pause_longer():
    text="ab cd "*400
    d=H.keystroke_delays(text,3); chars=list(text)
    after=[]; within=[]
    for i in range(1,len(chars)):
        if chars[i-1]==' ': after.append(d[i])
        elif chars[i-1].isalpha(): within.append(d[i])
    avg=lambda v:sum(v)/len(v)
    assert avg(after) > avg(within)+30.0

def test_timing_bounds():
    for s in range(0,500):
        assert 4<=H.move_step_delay_ms(s)<=12
        assert 55<=H.press_hold_ms(s)<=120

if __name__=="__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
