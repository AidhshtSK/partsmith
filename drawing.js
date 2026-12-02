/* ---------- 2-D engineering drawings (Drawing workspace) ---------- */
const DRW = (() => {
  const SHEETS = { A4: [297, 210], A3: [420, 297], Letter: [279.4, 215.9] };
  const SCALES = [20, 10, 5, 4, 2, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.04, 0.02, 0.01, 0.005];
  const nrm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const VIEWS = {
    front: { label: 'Front', d: [0, -1, 0], r: [1, 0, 0], u: [0, 0, 1] },
    top: { label: 'Top', d: [0, 0, 1], r: [1, 0, 0], u: [0, 1, 0] },
    right: { label: 'Right', d: [1, 0, 0], r: [0, 1, 0], u: [0, 0, 1] },
    iso: (() => { const d = nrm([1, -1, 0.85]), r = nrm(cr([0, 0, 1], d)); return { label: 'Isometric', d, r, u: cr(d, r) }; })(),
  };
  // Project triangles, find feature + silhouette edges, and split them into visible / hidden runs with a depth buffer
  function project(bodies, V) {
    const tris = [];
    for (const b of bodies) { const P = b.pos; for (let i = 0; i + 8 < P.length; i += 9) {
      const A = [P[i], P[i + 1], P[i + 2]], B = [P[i + 3], P[i + 4], P[i + 5]], C = [P[i + 6], P[i + 7], P[i + 8]];
      const n = cr([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]]); if (Math.hypot(...n) < 1e-12) continue;
      tris.push({ p: [A, B, C], n: nrm(n) });
    } }
    if (!tris.length) return null;
    const pr = p => [dt(p, V.r), dt(p, V.u), dt(p, V.d)];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const t of tris) { t.s = t.p.map(pr); for (const q of t.s) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); z0 = Math.min(z0, q[2]); z1 = Math.max(z1, q[2]); } }
    // depth buffer
    const N = 700, w = x1 - x0 || 1, h = y1 - y0 || 1, sc = (N - 1) / Math.max(w, h), GW = Math.ceil(w * sc) + 2, GH = Math.ceil(h * sc) + 2, zb = new Float32Array(GW * GH).fill(-Infinity);
    const gx = x => (x - x0) * sc, gy = y => (y - y0) * sc;
    for (const t of tris) {
      const [a, b, c] = t.s, ax = gx(a[0]), ay = gy(a[1]), bx = gx(b[0]), by = gy(b[1]), cx = gx(c[0]), cy = gy(c[1]);
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(den) < 1e-9) continue;
      const mnx = Math.max(0, Math.floor(Math.min(ax, bx, cx))), mxx = Math.min(GW - 1, Math.ceil(Math.max(ax, bx, cx))), mny = Math.max(0, Math.floor(Math.min(ay, by, cy))), mxy = Math.min(GH - 1, Math.ceil(Math.max(ay, by, cy)));
      for (let py = mny; py <= mxy; py++) for (let px = mnx; px <= mxx; px++) {
        const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den, l3 = 1 - l1 - l2;
        if (l1 < -0.02 || l2 < -0.02 || l3 < -0.02) continue;
        const z = l1 * a[2] + l2 * b[2] + l3 * c[2], k = py * GW + px; if (z > zb[k]) zb[k] = z;
      }
    }
    // edges: group every triangle edge by the infinite line it lies on, then compare overlapping pieces from
    // different faces. This finds real creases and silhouettes even where the mesh has T-junctions.
    const groups = new Map(), segs = [];
    for (const t of tris) for (let i = 0; i < 3; i++) {
      const a = t.p[i], b = t.p[(i + 1) % 3]; let dvec = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const L = Math.hypot(...dvec); if (L < 1e-6) continue;
      dvec = dvec.map(v => v / L); const k0 = dvec.findIndex(v => Math.abs(v) > 1e-6); if (dvec[k0] < 0) dvec = dvec.map(v => -v);
      const ta = dt(a, dvec), tb = dt(b, dvec), off = [a[0] - dvec[0] * ta, a[1] - dvec[1] * ta, a[2] - dvec[2] * ta];
      const key = dvec.map(v => Math.round(v * 500)).join(',') + '|' + off.map(v => Math.round(v * 50)).join(',');
      let g = groups.get(key); if (!g) { g = { d: dvec, off, list: [] }; groups.set(key, g); }
      g.list.push({ t0: Math.min(ta, tb), t1: Math.max(ta, tb), n: t.n });
    }
    const cosS = Math.cos(30 * Math.PI / 180), front = n => dt(n, V.d) > 1e-6;
    for (const g of groups.values()) {
      const L = g.list; if (L.length < 2) continue;
      const iv = [];
      for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
        const A = L[i], B = L[j], lo = Math.max(A.t0, B.t0), hi = Math.min(A.t1, B.t1); if (hi - lo < 1e-4) continue;
        const sharp = dt(A.n, B.n) < cosS, sil = front(A.n) !== front(B.n);
        if (sharp || sil) iv.push([lo, hi]);
      }
      if (!iv.length) continue;
      iv.sort((p, q) => p[0] - q[0]); const merged = [iv[0].slice()];
      for (const q of iv.slice(1)) { const m = merged[merged.length - 1]; if (q[0] <= m[1] + 1e-4) m[1] = Math.max(m[1], q[1]); else merged.push(q.slice()); }
      for (const [lo, hi] of merged) segs.push({ a: g.off.map((v, k) => v + g.d[k] * lo), b: g.off.map((v, k) => v + g.d[k] * hi) });
    }
    const eps = (z1 - z0) * 0.004 + 0.02, vis = [], hid = [];
    // an edge point is hidden only if every nearby pixel has a surface in front of it (keeps silhouettes next to nearer faces)
    const zAt = (x, y) => { const px = Math.round(gx(x)), py = Math.round(gy(y)); let m = Infinity; for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) { const X = px + ox, Y = py + oy; if (X >= 0 && Y >= 0 && X < GW && Y < GH) m = Math.min(m, zb[Y * GW + X]); } return m; };
    for (const e of segs) {
      const A = pr(e.a), B = pr(e.b), len = Math.hypot(B[0] - A[0], B[1] - A[1]); if (len * sc < 0.3) continue;
      const k = Math.max(2, Math.min(40, Math.ceil(len * sc / 3))); let run = null, runVis = null;
      for (let i = 0; i <= k; i++) {
        const t = i / k, x = A[0] + (B[0] - A[0]) * t, y = A[1] + (B[1] - A[1]) * t, z = A[2] + (B[2] - A[2]) * t, v = z >= zAt(x, y) - eps;
        if (run && v === runVis) { run[2] = x; run[3] = y; continue; }
        if (run) (runVis ? vis : hid).push(run);
        run = [x, y, x, y]; runVis = v;
        if (i > 0) { run[0] = A[0] + (B[0] - A[0]) * (i - 0.5) / k; run[1] = A[1] + (B[1] - A[1]) * (i - 0.5) / k; }
      }
      if (run) (runVis ? vis : hid).push(run);
    }
    return { vis, hid, x0, y0, x1, y1 };
  }
  const f1 = v => { const r = Math.round(v * 10) / 10; return (Math.abs(r - Math.round(r)) < 0.05 ? Math.round(r) : r).toString(); };
  const scaleTxt = s => s >= 1 ? `${s}:1` : `1:${Math.round(1 / s * 100) / 100}`;
  function arrow(x, y, dx, dy, L = 2.6, W = 0.9) { const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l; return `<path d="M${x} ${y}L${x - ux * L + uy * W} ${y - uy * L - ux * W}L${x - ux * L - uy * W} ${y - uy * L + ux * W}Z" class="ar"/>`; }
  function dimH(xa, xb, y, yRef, val) { // horizontal dimension at height y, extension lines from yRef
    const g = y > yRef ? 1 : -1;
    return `<g class="dim"><path d="M${xa} ${yRef + g * 1.5}V${y + g * 1.5}M${xb} ${yRef + g * 1.5}V${y + g * 1.5}M${xa} ${y}H${xb}"/>${arrow(xa, y, -1, 0)}${arrow(xb, y, 1, 0)}<text x="${(xa + xb) / 2}" y="${y - 1}" text-anchor="middle">${val}</text></g>`;
  }
  function dimV(ya, yb, x, xRef, val) {
    const g = x > xRef ? 1 : -1;
    return `<g class="dim"><path d="M${xRef + g * 1.5} ${ya}H${x + g * 1.5}M${xRef + g * 1.5} ${yb}H${x + g * 1.5}M${x} ${ya}V${yb}"/>${arrow(x, ya, 0, -1)}${arrow(x, yb, 0, 1)}<text x="${x - 1}" y="${(ya + yb) / 2}" text-anchor="middle" transform="rotate(-90 ${x - 1} ${(ya + yb) / 2})">${val}</text></g>`;
  }
  // hole call-outs: cut cylinders whose axis points along the view direction
  function holes(features, V, rotMat, bbox) {
    const out = [];
    for (const f of features) {
      if (f.hidden || f.op !== 'cut' || f.type !== 'cylinder') continue;
      const R = rotMat(f.rot), ax = [R[0][2], R[1][2], R[2][2]]; if (Math.abs(dt(ax, V.d)) < 0.999) continue;
      if (bbox && (f.pos.some((v, i) => v < bbox.min[i] - 1 || v > bbox.max[i] + 1))) continue;
      out.push({ x: dt(f.pos, V.r), y: dt(f.pos, V.u), d: f.p.d });
    }
    return out;
  }
  function centres(features, V, rotMat, bbox, p) {
    const out = [];
    for (const f of features) {
      if (f.hidden || f.type !== 'cylinder') continue;
      const R = rotMat(f.rot), ax = [R[0][2], R[1][2], R[2][2]]; if (Math.abs(dt(ax, V.d)) < 0.999) continue;
      if (bbox && f.pos.some((v, i) => v < bbox.min[i] - 1 || v > bbox.max[i] + 1)) continue;
      const x = dt(f.pos, V.r), y = dt(f.pos, V.u);
      if (x < p.x0 - 0.5 || x > p.x1 + 0.5 || y < p.y0 - 0.5 || y > p.y1 + 0.5) continue;
      if (f.p.d > 0.9 * Math.min(p.x1 - p.x0, p.y1 - p.y0)) continue; // the part itself, not a feature on it
      out.push({ x, y, d: f.p.d, cut: f.op === 'cut' });
    }
    return out;
  }
  // ordinate dimensions: one datum (0) and short readings to each feature, text spread so it never overlaps
  function ordinate(vals, axis, base, start, map, sc, opts_) {
    const MINGAP = 3.4, uniq = [...new Set(vals.map(v => Math.round(v * 10) / 10))].sort((a, b) => a - b), out = [];
    if (uniq.length < 2) return '';
    let shown = uniq; if (shown.length > (opts_.max || 10)) { const step = Math.ceil(shown.length / opts_.max); shown = shown.filter((_, i) => i % step === 0 || i === shown.length - 1); }
    // spread labels in screen order (screen y runs opposite to model y), keeping each as close to its feature as possible
    const pts = shown.map(v => ({ v, at: map(v) })).sort((a, b) => a.at - b.at); let last = -Infinity;
    for (const q of pts) { q.t = Math.max(q.at, last + MINGAP); last = q.t; }
    for (let i = pts.length - 2; i >= 0; i--) pts[i].t = Math.max(pts[i].at - MINGAP * 1.5, Math.min(pts[i].t, pts[i + 1].t - MINGAP));
    for (let i = 1; i < pts.length; i++) pts[i].t = Math.max(pts[i].t, pts[i - 1].t + MINGAP);
    let s = '<g class="dim">';
    for (const q of pts) {
      const label = f1(q.v - uniq[0]);
      if (axis === 'x') { s += `<path d="M${q.at} ${start}V${base - 3}L${q.t} ${base - 1}V${base}"/><text x="${q.t + 0.9}" y="${base + 0.6}" transform="rotate(90 ${q.t + 0.9} ${base + 0.6})">${label}</text>`; }
      else { s += `<path d="M${start} ${q.at}H${base + 3}L${base + 1} ${q.t}H${base}"/><text x="${base - 0.8}" y="${q.t + 0.9}" text-anchor="end">${label}</text>`; }
    }
    return s + '</g>';
  }
  function build(opts) {
    const { bodies, features, rotMat, title, partName, material, sheet = 'A4', views = ['front', 'top', 'right', 'iso'], hidden = true, scale = 'auto', standard = 'third' } = opts;
    const D = Object.assign({ overall: true, callouts: true, positions: true, heights: true }, opts.dimSet || {}), dims = D.overall || D.callouts || D.positions || D.heights;
    const [W, H] = SHEETS[sheet], M = 10, TB = { w: Math.min(170, W - 2 * M), h: 26 };
    const P = {}; for (const v of views) P[v] = project(bodies, VIEWS[v]);
    if (!Object.values(P).some(Boolean)) return null;
    const ortho = views.filter(v => v !== 'iso' && P[v]), hasIso = views.includes('iso') && P.iso;
    const size = v => P[v] ? [P[v].x1 - P[v].x0, P[v].y1 - P[v].y0] : [0, 0];
    // grid placement: third angle → top above front, right beside front; first angle mirrors it
    const pos = standard === 'first' ? { front: [0, 0], top: [0, 1], right: [1, 0], iso: [1, 1] } : { front: [0, 1], top: [0, 0], right: [1, 1], iso: [1, 0] };
    const gap = dims ? (D.positions || D.heights ? 30 : 22) : 10, areaW = W - 2 * M - 4, areaH = H - 2 * M - TB.h - 8;
    // column widths / row heights come from the actual view sizes, so long thin parts use the sheet well
    const layoutAt = s => {
      const cw = [0, 0], rh = [0, 0];
      for (const v of ortho) { const [w, h] = size(v), [c, r] = pos[v]; cw[c] = Math.max(cw[c], w * s); rh[r] = Math.max(rh[r], h * s); }
      return { cw, rh, need: [cw[0] + cw[1] + gap * (cw[1] > 0 ? 2 : 1) + (cw[1] > 0 ? 0 : 0), rh[0] + rh[1] + gap * 2 + 6] };
    };
    let s = scale === 'auto' ? null : +scale;
    if (!s) { s = SCALES[SCALES.length - 1]; for (const c of SCALES) { const L = layoutAt(c); if (L.need[0] <= areaW && L.need[1] <= areaH) { s = c; break; } } }
    const L = layoutAt(s);
    const usedW = L.cw[0] + L.cw[1] + gap * 2, usedH = L.rh[0] + L.rh[1] + gap * 2;
    const left = M + Math.max(gap, (areaW - usedW) / 2 + gap), top = M + Math.max(gap / 2, (areaH - usedH) / 2 + gap / 2);
    const centre = v => { const [c, r] = pos[v]; return [left + (c ? L.cw[0] + gap * 1.5 + L.cw[1] / 2 : L.cw[0] / 2), top + (r ? L.rh[0] + gap * 1.5 + L.rh[1] / 2 : L.rh[0] / 2)]; };
    const esc_ = t => String(t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}mm" height="${H}mm" font-family="Helvetica, Arial, sans-serif">
<style>.v{stroke:#111;stroke-width:.35;fill:none;stroke-linecap:round}.h{stroke:#555;stroke-width:.18;fill:none;stroke-dasharray:1.6 .9}.dim path{stroke:#1a4fb5;stroke-width:.18;fill:none}.ar{fill:#1a4fb5;stroke:none}.dim text,.co{fill:#1a4fb5;font-size:2.5px}.cm{stroke:#1a4fb5;stroke-width:.18;fill:none}.vl{font-size:3px;fill:#111}.vs{font-size:2.3px;fill:#555}.tb text{fill:#111}.tbl{font-size:2.2px;fill:#555}.tbv{font-size:3.4px}</style>
<rect width="${W}" height="${H}" fill="#fff"/><rect x="${M / 2}" y="${M / 2}" width="${W - M}" height="${H - M}" fill="none" stroke="#111" stroke-width=".5"/>`;
    const drawView = (v, ox, oy, sc, withDims) => {
      const p = P[v], vw = (p.x1 - p.x0) * sc, vh = (p.y1 - p.y0) * sc, X = x => ox - vw / 2 + (x - p.x0) * sc, Y = y => oy + vh / 2 - (y - p.y0) * sc;
      const seg = (Ls, cls) => Ls.length ? `<path class="${cls}" d="${Ls.map(q => `M${X(q[0]).toFixed(2)} ${Y(q[1]).toFixed(2)}L${X(q[2]).toFixed(2)} ${Y(q[3]).toFixed(2)}`).join('')}"/>` : '';
      let out = '';
      if (hidden && v !== 'iso') out += seg(p.hid, 'h');
      out += seg(p.vis, 'v');
      if (withDims) {
        // overall dimensions; the text moves outside when the span is too short to hold it
        const tw = t => t.length * 1.5 + 2;
        const hasPos = D.positions && centres(features, VIEWS[v], rotMat, opts.bbox, p).some(c => c.d * sc >= 0.6), dimOff = hasPos ? 21 : 7;
        const wTxt = f1(p.x1 - p.x0), hTxt = f1(p.y1 - p.y0);
        if (D.overall) out += vw > tw(wTxt) ? dimH(X(p.x0), X(p.x1), Y(p.y0) + dimOff, Y(p.y0), wTxt) : `<g class="dim"><path d="M${X(p.x0)} ${Y(p.y0) + 1.5}V${Y(p.y0) + 8.5}M${X(p.x1)} ${Y(p.y0) + 1.5}V${Y(p.y0) + 8.5}M${X(p.x0) - 4} ${Y(p.y0) + 7}H${X(p.x1) + 4}"/><text x="${X(p.x1) + 5}" y="${Y(p.y0) + 8}">${wTxt}</text></g>`;
        if (D.overall) out += vh > tw(hTxt) ? dimV(Y(p.y1), Y(p.y0), X(p.x1) + 7, X(p.x1), hTxt) : `<g class="dim"><path d="M${X(p.x1) + 1.5} ${Y(p.y1)}H${X(p.x1) + 8.5}M${X(p.x1) + 1.5} ${Y(p.y0)}H${X(p.x1) + 8.5}M${X(p.x1) + 7} ${Y(p.y1) - 4}V${Y(p.y0) + 4}"/><text x="${X(p.x1) + 9}" y="${Y(p.y1) - 2}">${hTxt}</text></g>`;
        // hole call-outs: only holes that are big enough to read at this scale, the 3 most common sizes,
        // labels stacked in a tidy column beside the view so leaders never fan across the sheet
        const groups = {};
        if (D.callouts) for (const hl of holes(features, VIEWS[v], rotMat, opts.bbox)) { if (hl.d * sc < 0.8 || hl.x < p.x0 - 0.5 || hl.x > p.x1 + 0.5 || hl.y < p.y0 - 0.5 || hl.y > p.y1 + 0.5) continue; (groups[hl.d] = groups[hl.d] || []).push(hl); }
        const ranked = Object.entries(groups).sort((a_, b_) => b_[1].length - a_[1].length || b_[0] - a_[0]), shown = ranked.slice(0, 3);
        const colX = X(p.x1) + 16, used = [];
        shown.forEach(([d, list], i) => {
          for (const hl of list) { const x = X(hl.x), y = Y(hl.y), r = +d / 2 * sc + 0.8; out += `<path class="cm" d="M${x - r} ${y}H${x + r}M${x} ${y - r}V${y + r}"/>`; }
          // label sits level with the right-most hole of the group, nudged down to avoid other labels
          const f = list.reduce((a_, b_) => b_.x > a_.x || (b_.x === a_.x && b_.y > a_.y) ? b_ : a_), x = X(f.x), y = Y(f.y);
          let ly = y - 2.5; while (used.some(u => Math.abs(u - ly) < 3.6)) ly += 3.8; used.push(ly);
          out += `<path class="cm" d="M${x} ${y}L${colX - 2} ${ly}H${colX}"/><text class="co" x="${colX + 0.6}" y="${ly + 0.9}">${list.length > 1 ? list.length + '× ' : ''}⌀${f1(+d)}</text>`;
        });
        // hole / boss positions from the bottom-left corner (datum 0,0), only on the view looking down the hole axis
        if (D.positions) {
          const cs = centres(features, VIEWS[v], rotMat, opts.bbox, p).filter(c => c.d * sc >= 0.6);
          if (cs.length) {
            out += `<path class="cm" d="M${X(p.x0) - 2} ${Y(p.y0)}H${X(p.x0) + 3}M${X(p.x0)} ${Y(p.y0) - 3}V${Y(p.y0) + 2}"/>`;
            out += ordinate([p.x0, ...cs.map(c => c.x)], 'x', Y(p.y0) + 7, Y(p.y0) + 1.5, X, sc, { max: 10 });
            out += ordinate([p.y0, ...cs.map(c => c.y)], 'y', X(p.x0) - 7, X(p.x0) - 1.5, Y, sc, { max: 10 });
          }
        }
        // height levels (shoulders, plate tops, bosses) on the front view, read from long horizontal edges
        if (D.heights && v === 'front') {
          const lv = p.vis.filter(q => Math.abs(q[1] - q[3]) < 1e-3 && Math.abs(q[2] - q[0]) >= 0.15 * (p.x1 - p.x0)).map(q => q[1]);
          if (lv.length) out += ordinate([p.y0, p.y1, ...lv], 'y', X(p.x0) - 7, X(p.x0) - 1.5, Y, sc, { max: 8 });
        }
        if (ranked.length > 3) out += `<text class="co" x="${colX + 0.6}" y="${Y(p.y0) + 0.9}">+${ranked.length - 3} more hole sizes</text>`;
      }
      return { out, vh };
    };
    for (const v of ortho) {
      const [ox, oy] = centre(v), r = drawView(v, ox, oy, s, dims);
      svg += r.out + `<text class="vl" x="${ox}" y="${oy + r.vh / 2 + (D.positions && v === 'top' ? 30 : dims ? 15 : 6)}" text-anchor="middle">${VIEWS[v].label}</text>`;
    }
    let isoScale = null;
    if (hasIso) {
      // the isometric view gets its own scale to fill the free cell
      // the free rectangle left for the isometric view, measured from the placed orthographic views
      const [c, r] = pos.iso, colSplit = left + L.cw[0] + gap, rowSplit = top + L.rh[0] + gap;
      const fx0 = c ? colSplit + 6 : M + 4, fx1 = c ? M + areaW : colSplit - gap, fy0 = r ? rowSplit + 4 : M + 4, fy1 = r ? M + areaH : rowSplit - gap * 0.6;
      const cellW = Math.max(30, fx1 - fx0), cellH = Math.max(24, fy1 - fy0 - 8);
      const [w, h] = size('iso'); let si = SCALES[SCALES.length - 1];
      for (const cnd of SCALES) if (w * cnd <= cellW && h * cnd <= cellH) { si = cnd; break; }
      isoScale = si;
      const ox = (fx0 + fx1) / 2, oy = (fy0 + fy1) / 2 - 4;
      const rr = drawView('iso', ox, oy, si, false);
      svg += rr.out + `<text class="vl" x="${ox}" y="${oy + rr.vh / 2 + 6}" text-anchor="middle">Isometric</text>` + (si !== s ? `<text class="vs" x="${ox}" y="${oy + rr.vh / 2 + 9.5}" text-anchor="middle">Scale ${scaleTxt(si)}</text>` : '');
    }
    // title block; long values shrink to fit instead of being cut off
    const tx = W - M / 2 - TB.w, ty = H - M / 2 - TB.h;
    const fit = (t, w, base) => Math.max(2, Math.min(base, (w - 3) / (String(t).length * 0.55)));
    const cellT = (x, y, w, label, val, big) => `<rect x="${tx + x}" y="${ty + y}" width="${w}" height="13" fill="none" stroke="#111" stroke-width=".25"/><text class="tbl" x="${tx + x + 1.5}" y="${ty + y + 3.6}">${label}</text><text x="${tx + x + 1.5}" y="${ty + y + 10}" font-size="${fit(val, w, 3.4).toFixed(2)}"${big ? ' font-weight="700"' : ''}>${esc_(val)}</text>`;
    svg += `<g class="tb"><rect x="${tx}" y="${ty}" width="${TB.w}" height="${TB.h}" fill="#fff" stroke="#111" stroke-width=".5"/>`
      + cellT(0, 0, 70, 'Title', title, true) + cellT(70, 0, 35, 'Part', partName) + cellT(105, 0, 35, 'Material', material) + cellT(140, 0, TB.w - 140, 'Sheet', '1 / 1')
      + cellT(0, 13, 70, 'Drawn', 'Partsmith · ' + new Date().toISOString().slice(0, 10)) + cellT(70, 13, 35, 'Scale', scaleTxt(s)) + cellT(105, 13, 35, 'Units', 'mm') + cellT(140, 13, TB.w - 140, 'Projection', standard === 'first' ? 'First angle' : 'Third angle') + '</g>';
    svg += `<text x="${M}" y="${H - M / 2 - 2}" font-size="2.2" fill="#555">General tolerance ±0.2 mm unless stated. Do not scale drawing.</text></svg>`;
    return { svg, scale: s, isoScale, W, H };
  }
  return { build, SHEETS };
})();
