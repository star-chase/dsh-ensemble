"""CDP screencast recorder -> constant-30fps H.264 (full frame, or a cropped zoom of the same take).
Chrome runs with --force-device-scale-factor=DSF so screencast frames are DSF x the CSS viewport."""
import base64, os, shutil, subprocess, time, pathlib

DSF = 3
VIEWPORT = {"width": 1280, "height": 720}  # CSS px; 1920x1080 output = 150% UI zoom
CHROME_ARGS = ["--no-sandbox", f"--force-device-scale-factor={DSF}", "--hide-scrollbars"]
FRAMES_ROOT = pathlib.Path(os.environ.get("DEMO_FRAMES", "/tmp/demo-frames"))

CURSOR_JS = r"""
(() => {
  if (window.__demoCursor) return; window.__demoCursor = true;
  const add = () => {
    if (!document.body) return setTimeout(add, 50);
    const c = document.createElement('div');
    c.id = '__demo_cursor';
    c.style.cssText = 'position:fixed;left:-60px;top:-60px;width:24px;height:24px;z-index:2147483647;pointer-events:none;transition:transform .08s;';
    c.innerHTML = '<svg width="24" height="24" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 13.8 L10.6 20.4 L13.4 19.1 L10.4 12.6 L16.6 12.6 Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.body.appendChild(c);
    if (window.__demoCursorPos) { c.style.left = window.__demoCursorPos[0] - 3 + 'px'; c.style.top = window.__demoCursorPos[1] - 2 + 'px' }
    document.addEventListener('mousemove', (e) => { c.style.left = e.clientX - 3 + 'px'; c.style.top = e.clientY - 2 + 'px' }, true);
    document.addEventListener('mousedown', (e) => {
      c.style.transform = 'scale(.85)';
      const r = document.createElement('div');
      r.style.cssText = 'position:fixed;left:' + (e.clientX - 18) + 'px;top:' + (e.clientY - 18) + 'px;width:36px;height:36px;border-radius:50%;border:3px solid rgba(255,190,60,.95);z-index:2147483646;pointer-events:none;transition:all .45s ease-out;opacity:1';
      document.body.appendChild(r);
      requestAnimationFrame(() => { r.style.transform = 'scale(1.8)'; r.style.opacity = '0' });
      setTimeout(() => r.remove(), 600);
    }, true);
    document.addEventListener('mouseup', () => { c.style.transform = '' }, true);
  };
  add();
})();
"""
TICKER_JS = """() => { if (window.__tick) return; const s = document.createElement('div'); s.style.cssText = 'position:fixed;right:4px;bottom:4px;width:6px;height:6px;opacity:0.01;background:#111;z-index:2147483647;pointer-events:none'; document.body.appendChild(s); let i = 0; window.__tick = setInterval(() => { s.style.transform = 'translateX(' + (i++ % 2) + 'px)' }, 33) }"""


def new_context(browser, **kw):
    return browser.new_context(viewport=VIEWPORT, **kw)


class Recorder:
    def __init__(self, page, name="rec", dsf=None):
        self.dsf = dsf or DSF
        self.page = page
        self.cdp = page.context.new_cdp_session(page)
        self.frames = []  # (wall_time, path)
        self.marks = {}
        self.dir = FRAMES_ROOT / f"{name}-{int(time.time() * 1000)}"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.stopped = False
        self.cdp.on("Page.screencastFrame", self._on)

    def _on(self, ev):
        if not self.stopped:
            try:
                fn = self.dir / f"{len(self.frames):06d}.jpg"
                fn.write_bytes(base64.b64decode(ev["data"]))
                # Chrome's own capture time (wall clock, seconds): Python may read the event late, so time.time() here would lag
                ts = (ev.get("metadata") or {}).get("timestamp") or time.time()
                self.frames.append((ts, fn))
            except OSError:
                pass
        try:
            self.cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]})
        except Exception:
            pass

    def start(self):
        self.cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 92, "maxWidth": int(VIEWPORT["width"] * self.dsf), "maxHeight": int(VIEWPORT["height"] * self.dsf), "everyNthFrame": 1})
        self.tick()
        self.mark("start")

    def tick(self):
        try:
            self.page.evaluate(TICKER_JS)
        except Exception:
            pass

    def mark(self, name):
        self.marks[name] = time.time()
        return self.marks[name]

    def stop(self):
        self.mark("stop")
        self.stopped = True
        try:
            self.cdp.send("Page.stopScreencast")
        except Exception:
            pass
        time.sleep(0.3)

    def cleanup(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def encode(self, out, t_from=None, t_to=None, crop=None, still=1.0, speed=1.0, fps=30):
        """crop = (x, y, w, h) in CSS px (16:9 recommended); output is always 1920x1080."""
        t_from = t_from or self.marks["start"]
        t_to = t_to or self.marks["stop"]
        assert len([f for f in self.frames if t_from < f[0] <= t_to]) > 2, f"no frames for {out}"
        wd = FRAMES_ROOT / ("enc-" + pathlib.Path(out).stem)
        shutil.rmtree(wd, ignore_errors=True); wd.mkdir(parents=True)
        # resample to an exact 30fps image sequence (latest frame at or before each tick)
        n = int((t_to - t_from) / speed * fps)
        j = 0
        for k in range(n + 1):
            tt = t_from + k * speed / fps
            while j + 1 < len(self.frames) and self.frames[j + 1][0] <= tt:
                j += 1
            os.link(self.frames[j][1], wd / f"{k:06d}.jpg")
        vf = []
        if crop:
            x, y, w, h = [int(round(v * self.dsf)) for v in crop]
            w -= w % 2; h -= h % 2
            vf.append(f"crop={w}:{h}:{x}:{y}")
        vf += ["scale=1920:1080:flags=lanczos", f"fps={fps}", f"tpad=start_duration={still}:start_mode=clone:stop_duration={still}:stop_mode=clone", "format=yuv420p"]
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(fps), "-i", str(wd / "%06d.jpg"), "-vf", ",".join(vf), "-r", str(fps), "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-movflags", "+faststart", "-an", str(out)]
        subprocess.run(cmd, check=True)
        shutil.rmtree(wd, ignore_errors=True)
        return out


def contact_sheet(video, out, cols=4, rows=3):
    dur = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", video]).decode().strip())
    n = cols * rows
    fps = n / dur
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", video, "-vf", f"fps={fps:.5f},scale=480:-1,drawtext=text='%{{pts\\:hms}}':x=8:y=8:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.6,tile={cols}x{rows}", "-frames:v", "1", out], check=True)
    return dur
