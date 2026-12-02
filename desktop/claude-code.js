// Runs prompts through the user's installed Claude Code CLI (`claude -p`), headless.
const { spawn, execFile } = require('child_process');
const os = require('os'), fs = require('fs'), path = require('path');

const isWin = process.platform === 'win32';
const work = path.join(os.tmpdir(), 'partsmith-claude');
fs.mkdirSync(work, { recursive: true });
const running = new Map();

function check() {
  return new Promise(res => execFile(isWin ? 'claude.cmd' : 'claude', ['--version'], { shell: isWin, timeout: 15000 }, (err, out) =>
    res(err ? { ok: false, error: 'Claude Code not found. Install it (npm i -g @anthropic-ai/claude-code) and sign in by running `claude` once.' } : { ok: true, version: String(out).trim() })));
}

function saveImage(name, bytes) {
  const p = path.join(work, Date.now() + '_' + String(name).replace(/[^\w.-]/g, '_'));
  fs.writeFileSync(p, Buffer.from(bytes)); return p;
}

// onText(partial) is called as text streams in
function ask({ id, prompt, image, complex }, onText) {
  return new Promise(resolve => {
    let full = prompt;
    if (image) full += `\n\nAn image is attached at: ${image}\nRead it with the Read tool before answering.`;
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--max-turns', image ? '3' : '1'];
    if (image) args.push('--allowedTools', 'Read');
    args.push('--append-system-prompt', 'You are running inside the Partsmith CAD app. Answer with exactly the JSON the instructions ask for and nothing else. Do not use tools except to read an attached image.');
    if (process.env.PARTSMITH_MODEL) args.push('--model', process.env.PARTSMITH_MODEL); else if (!complex) args.push('--model', 'sonnet');
    const child = spawn(isWin ? 'claude.cmd' : 'claude', args, { cwd: work, shell: isWin, windowsHide: true });
    running.set(id, child);
    let buf = '', text = '', result = null, err = '';
    child.stdout.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
        let m; try { m = JSON.parse(line); } catch (e) { continue; }
        if (m.type === 'assistant' && m.message && Array.isArray(m.message.content)) {
          for (const c of m.message.content) if (c.type === 'text') { text += c.text; onText && onText(text); }
        } else if (m.type === 'result') result = m;
      }
    });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { running.delete(id); resolve({ error: e.message }); });
    child.on('close', code => {
      running.delete(id);
      if (child.killed) return resolve({ error: 'Stopped', aborted: true });
      if (result && !result.is_error) return resolve({ text: typeof result.result === 'string' && result.result ? result.result : text });
      resolve({ error: (result && result.result) || err.trim().slice(-500) || 'Claude Code exited with code ' + code });
    });
    child.stdin.end(full);
  });
}
function cancel(id) { const c = running.get(id); if (c) { c.kill(); running.delete(id); } }
module.exports = { check, ask, cancel, saveImage };
