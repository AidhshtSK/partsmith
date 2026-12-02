"""Captures the screenshots and demo clips used in the README.
Runs in GitHub Actions (needs network for three.js from the CDN). Assistant replies are canned for the demo."""
import json, os, subprocess, glob, shutil
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs', 'media'); os.makedirs(OUT, exist_ok=True)
URL = 'file://' + os.path.join(ROOT, 'index.html')
REPLY = {"reply": "Added a 20 mm knob with a 6 mm shaft hole as a separate part.", "checks": ["Shaft hole is 6.2 mm for fit"],
         "changes": {"add": [{"id": "f90", "name": "Knob", "type": "cylinder", "op": "new", "p": {"d": 20, "h": 12}, "pos": [75, 0, 6]},
                             {"id": "f91", "name": "Knob grip", "type": "torus", "op": "add", "p": {"D": 20, "d": 3}, "pos": [75, 0, 10]},
                             {"id": "f92", "name": "Shaft hole", "type": "cylinder", "op": "cut", "p": {"d": 6.2, "h": 14}, "pos": [75, 0, 6]}]},
         "actions": [{"do": "view", "v": "iso"}]}
MOCK = """window.claude={use:async n=>n==='sample'?Object.assign(async(i,o)=>{const t=%s;let s='';for(let k=0;k<t.length;k+=24){s=t.slice(0,k+24);o&&o.onText&&o.onText({text:s});await new Promise(r=>setTimeout(r,40))}return {text:t}},{limits:async()=>({images:true})}):null};""" % json.dumps(json.dumps(REPLY))

def wait(pg, ms=900): pg.wait_for_timeout(ms)
def shot(pg, name): pg.screenshot(path=os.path.join(OUT, name + '.png')); print('shot', name)
def fresh(pg):
    pg.goto(URL); wait(pg, 2500)
    pg.evaluate("localStorage.clear()"); pg.reload(); wait(pg, 3000)

def to_gif(webm, name, start=0.0):
    mp4 = os.path.join(OUT, name + '.mp4'); gif = os.path.join(OUT, name + '.gif')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', str(start), '-i', webm, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4], check=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', str(start), '-i', webm, '-vf', 'fps=12,scale=900:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer', gif], check=True)
    print('clip', name)

def clip(b, name, fn, size=(1280, 800)):
    vd = os.path.join(OUT, '_v'); shutil.rmtree(vd, ignore_errors=True)
    ctx = b.new_context(viewport={'width': size[0], 'height': size[1]}, record_video_dir=vd, record_video_size={'width': size[0], 'height': size[1]})
    ctx.add_init_script(MOCK); pg = ctx.new_page(); fresh(pg); t0 = pg.evaluate('performance.now()')
    fn(pg); wait(pg, 800); ctx.close()
    to_gif(glob.glob(vd + '/*.webm')[0], name, start=5.0); shutil.rmtree(vd, ignore_errors=True)

def drag(pg, x0, y0, x1, y1, steps=40, button='left'):
    pg.mouse.move(x0, y0); pg.mouse.down(button=button)
    for i in range(1, steps + 1): pg.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); pg.wait_for_timeout(25)
    pg.mouse.up(button=button)

def view_centre(pg):
    r = pg.eval_on_selector('#view', 'e=>{const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}'); return r

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    # ---------- screenshots ----------
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=1); ctx.add_init_script(MOCK); pg = ctx.new_page(); fresh(pg)
    shot(pg, 'main')
    pg.fill('#prompt', 'Add a knob with a 6 mm shaft hole next to the plate'); pg.click('#send'); wait(pg, 4000); shot(pg, 'assistant')
    pg.click('#vPrint'); wait(pg, 2500); shot(pg, 'print-layout'); pg.click('#vPrint'); wait(pg, 1500)
    pg.keyboard.press('Alt+s'); wait(pg, 1500); shot(pg, 'section'); pg.keyboard.press('Alt+s'); wait(pg, 800)
    pg.click('#view', position={'x': 400, 'y': 300}); pg.keyboard.press('Control+a'); pg.click('#vXf'); wait(pg, 1200); shot(pg, 'move-rotate'); pg.click('#xfDone')
    pg.click('text=File'); pg.click('text=New drawing…'); wait(pg, 3500); shot(pg, 'drawing'); pg.click('#dwClose'); wait(pg, 600)
    ctx.close()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True); ctx.add_init_script(MOCK); pg = ctx.new_page(); fresh(pg); shot(pg, 'mobile'); ctx.close()
    # ---------- clips ----------
    def assistant(pg):
        pg.click('#prompt'); pg.keyboard.type('Add a knob with a 6 mm shaft hole next to the plate', delay=35); wait(pg, 300); pg.click('#send'); wait(pg, 6000)
    clip(b, 'demo-assistant', assistant)
    def navigate(pg):
        cx, cy = view_centre(pg)
        drag(pg, cx - 150, cy, cx + 150, cy - 60, 60); wait(pg, 400)
        for _ in range(14): pg.mouse.move(cx + 40, cy + 20); pg.mouse.wheel(0, -120); wait(pg, 90)
        wait(pg, 500)
        for _ in range(14): pg.mouse.wheel(0, 120); wait(pg, 90)
        pg.keyboard.press('Home'); wait(pg, 1200)
    clip(b, 'demo-navigate', navigate)
    def move(pg):
        pg.click('#view', position={'x': 400, 'y': 300}); pg.keyboard.press('Control+a'); pg.click('#vXf'); wait(pg, 1200)
        pg.fill('#xfRZ', '45'); wait(pg, 400); pg.click('#xfApply'); wait(pg, 2000)
        pg.fill('#xfDZ', '20'); wait(pg, 400); pg.click('#xfApply'); wait(pg, 2000)
        pg.click('#xfDrop'); wait(pg, 2000)
    clip(b, 'demo-move', move)
    def drawing(pg):
        pg.click('text=File'); pg.click('text=New drawing…'); wait(pg, 3500)
        r = pg.eval_on_selector('#dwSheet', 'e=>{const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}')
        pg.mouse.move(*r)
        for _ in range(6): pg.mouse.wheel(0, -150); wait(pg, 150)
        wait(pg, 800)
        for _ in range(6): pg.mouse.wheel(0, 150); wait(pg, 150)
        wait(pg, 800)
    clip(b, 'demo-drawing', drawing)
    b.close()
