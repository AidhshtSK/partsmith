/* Partsmith core: primitives, CSG booleans, exporters, Fusion 360 script generator.
   Units: millimetres. Z is up. */
const Core = (() => {
  const EPS = 1e-5;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  /* ---------- BSP CSG (after Evan Wallace's csg.js, MIT) ---------- */
  class Vtx {
    constructor(p, n) { this.p = p; this.n = n; }
    clone() { return new Vtx(this.p.slice(), this.n.slice()); }
    flip() { this.n = [-this.n[0], -this.n[1], -this.n[2]]; }
    interp(o, t) { return new Vtx(lerp(this.p, o.p, t), norm(lerp(this.n, o.n, t))); }
  }
  class Plane {
    constructor(n, w) { this.n = n; this.w = w; }
    clone() { return new Plane(this.n.slice(), this.w); }
    flip() { this.n = [-this.n[0], -this.n[1], -this.n[2]]; this.w = -this.w; }
    static of(vs) { // Newell's method: robust for slivers
      let n = [0, 0, 0], c = [0, 0, 0];
      for (let i = 0; i < vs.length; i++) {
        const a = vs[i].p, b = vs[(i + 1) % vs.length].p;
        n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]);
        c[0] += a[0]; c[1] += a[1]; c[2] += a[2];
      }
      const l = Math.hypot(n[0], n[1], n[2]);
      if (l < 1e-12) return null;
      n = [n[0] / l, n[1] / l, n[2] / l];
      return new Plane(n, dot(n, [c[0] / vs.length, c[1] / vs.length, c[2] / vs.length]));
    }
    split(poly, cf, cb, f, b) {
      const COP = 0, FR = 1, BK = 2, SP = 3, types = [];
      let pt = 0;
      for (const v of poly.v) { const t = dot(this.n, v.p) - this.w; const ty = t < -EPS ? BK : t > EPS ? FR : COP; pt |= ty; types.push(ty); }
      if (pt === COP) (dot(this.n, poly.plane.n) > 0 ? cf : cb).push(poly);
      else if (pt === FR) f.push(poly);
      else if (pt === BK) b.push(poly);
      else {
        const F = [], B = [], n = poly.v.length;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n, ti = types[i], tj = types[j], vi = poly.v[i], vj = poly.v[j];
          if (ti !== BK) F.push(vi);
          if (ti !== FR) B.push(ti !== BK ? vi.clone() : vi);
          if ((ti | tj) === SP) {
            const t = (this.w - dot(this.n, vi.p)) / dot(this.n, sub(vj.p, vi.p));
            const v = vi.interp(vj, t); F.push(v); B.push(v.clone());
          }
        }
        if (F.length >= 3) f.push(new Poly(F, poly.plane.clone()));
        if (B.length >= 3) b.push(new Poly(B, poly.plane.clone()));
      }
    }
  }
  class Poly {
    constructor(v, plane) { this.v = v; this.plane = plane || Plane.of(v); }
    clone() { return new Poly(this.v.map(x => x.clone()), this.plane.clone()); }
    flip() { this.v.reverse(); for (const v of this.v) v.flip(); this.plane.flip(); }
  }
  class Node {
    constructor(polys) { this.plane = null; this.front = null; this.back = null; this.polys = []; if (polys) this.build(polys); }
    each(fn) { const st = [this]; while (st.length) { const n = st.pop(); fn(n); if (n.front) st.push(n.front); if (n.back) st.push(n.back); } }
    invert() { this.each(n => { for (const p of n.polys) p.flip(); if (n.plane) n.plane.flip(); const t = n.front; n.front = n.back; n.back = t; }); }
    clipPolygons(polys) {
      const out = [], st = [[this, polys]];
      while (st.length) {
        const [node, ps] = st.pop();
        if (!node.plane) { for (const p of ps) out.push(p); continue; }
        const f = [], b = [];
        for (const p of ps) node.plane.split(p, f, b, f, b);
        if (node.front) st.push([node.front, f]); else for (const p of f) out.push(p);
        if (node.back) st.push([node.back, b]);
      }
      return out;
    }
    clipTo(bsp) { this.each(n => { n.polys = bsp.clipPolygons(n.polys); }); }
    all() { const out = []; this.each(n => { for (const p of n.polys) out.push(p); }); return out; }
    build(polys) {
      const st = [[this, polys]];
      while (st.length) {
        const [node, ps] = st.pop();
        if (!ps.length) continue;
        if (!node.plane) node.plane = ps[0].plane.clone();
        const f = [], b = [];
        for (const p of ps) node.plane.split(p, node.polys, node.polys, f, b);
        if (f.length) { if (!node.front) node.front = new Node(); st.push([node.front, f]); }
        if (b.length) { if (!node.back) node.back = new Node(); st.push([node.back, b]); }
      }
    }
  }
  const bbox = polys => {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const p of polys) for (const v of p.v) for (let i = 0; i < 3; i++) { if (v.p[i] < mn[i]) mn[i] = v.p[i]; if (v.p[i] > mx[i]) mx[i] = v.p[i]; }
    return { mn, mx };
  };
  const overlap = (A, B) => { const a = bbox(A), b = bbox(B); for (let i = 0; i < 3; i++) if (a.mx[i] < b.mn[i] - EPS || b.mx[i] < a.mn[i] - EPS) return false; return true; };
  const cl = ps => ps.map(p => p.clone());
  // Point-in-solid by ray parity (3 rays, majority), for checking the local booleans below
  function inside(polys, q) {
    const dirs = [[0.5773, 0.5774, 0.5772], [-0.6123, 0.3511, 0.7085], [0.2311, -0.8913, 0.3901]];
    let votes = 0;
    for (const d of dirs) {
      let hits = 0;
      for (const p of polys) { const v = p.v, a = v[0].p;
        for (let j = 1; j < v.length - 1; j++) { const b = v[j].p, c = v[j + 1].p;
          const e1 = sub(b, a), e2 = sub(c, a), h = cross(d, e2), det = dot(e1, h); if (Math.abs(det) < 1e-12) continue;
          const f = 1 / det, s = sub(q, a), u = f * dot(s, h); if (u < 0 || u > 1) continue;
          const qq = cross(s, e1), w = f * dot(d, qq); if (w < 0 || u + w > 1) continue;
          if (f * dot(e2, qq) > 1e-9) hits++; } }
      if (hits % 2) votes++;
    }
    return votes >= 2;
  }
  // Big bodies (imported meshes, long feature lists): only the polygons near the tool take part in the boolean.
  // The far polygons can't change. The tool's surviving pieces are checked against the whole body; if any looks
  // wrong (open meshes, coplanar edge cases) the full boolean runs instead, so results never get worse.
  function localBool(A, B, isUnion) {
    if (A.length < 800 || localBool.off) return null;
    const tb = bbox(B), pad = 1e-3, near = [], far = [];
    for (const p of A) { let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const v of p.v) for (let i = 0; i < 3; i++) { if (v.p[i] < lo[i]) lo[i] = v.p[i]; if (v.p[i] > hi[i]) hi[i] = v.p[i]; }
      let hit = true; for (let i = 0; i < 3; i++) if (hi[i] < tb.mn[i] - pad || lo[i] > tb.mx[i] + pad) { hit = false; break; }
      (hit ? near : far).push(p); }
    if (!near.length || near.length > A.length * 0.5) return null;
    const a = new Node(cl(near)), b = new Node(cl(B));
    if (isUnion) { a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); }
    else { a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); }
    const kept = b.all();
    for (const p of kept) {
      const ctr = [0, 1, 2].map(i => p.v.reduce((s, v) => s + v.p[i], 0) / p.v.length);
      // pieces lying on one of the body's faces are decided by the coplanar rules, which the local BSP has
      if (near.some(q => Math.abs(Math.abs(dot(q.plane.n, p.plane.n)) - 1) < 1e-6 && Math.abs(dot(q.plane.n, ctr) - q.plane.w) < 1e-5)) continue;
      const nudge = ctr.map((x, i) => x - p.plane.n[i] * 1e-4); // just inside the tool's piece, away from shared edges
      if (inside(A, nudge) !== !isUnion) return null;
    }
    if (isUnion) { a.build(kept); return cl(far).concat(a.all()); }
    a.build(kept); a.invert(); return cl(far).concat(a.all());
  }
  function union(A, B) {
    if (!A.length) return cl(B); if (!B.length) return cl(A);
    if (!overlap(A, B)) return cl(A).concat(cl(B));
    { const r = localBool(A, B, true); if (r) return r; }
    const a = new Node(cl(A)), b = new Node(cl(B));
    a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all());
    return a.all();
  }
  function subtract(A, B) {
    if (!A.length || !B.length || !overlap(A, B)) return A;
    { const r = localBool(A, B, false); if (r) return r; }
    const a = new Node(cl(A)), b = new Node(cl(B));
    a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all()); a.invert();
    return a.all();
  }

  /* ---------- Imported meshes: ref -> Float32Array of triangle xyz, centred on origin ---------- */
  const meshes = new Map();
  function parseMesh(buf, name) {
    const u8 = new Uint8Array(buf), head = new TextDecoder().decode(u8.slice(0, 512)).trimStart();
    let pos = [];
    if (/\.obj$/i.test(name)) {
      const V = [];
      for (const line of new TextDecoder().decode(u8).split(/\r?\n/)) {
        const t = line.trim().split(/\s+/);
        if (t[0] === 'v') V.push([+t[1], +t[2], +t[3]]);
        else if (t[0] === 'f') { const ix = t.slice(1).map(s => { const i = parseInt(s, 10); return i < 0 ? V.length + i : i - 1; }); for (let k = 1; k < ix.length - 1; k++) for (const j of [ix[0], ix[k], ix[k + 1]]) pos.push(...(V[j] || [0, 0, 0])); }
      }
    } else {
      const dv = new DataView(buf), n = u8.length >= 84 ? dv.getUint32(80, true) : 0;
      if (u8.length >= 84 && 84 + n * 50 === u8.length) {
        for (let i = 0, o = 84; i < n; i++, o += 50) for (let k = 0; k < 9; k++) pos.push(dv.getFloat32(o + 12 + k * 4, true));
      } else if (head.startsWith('solid')) {
        const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g, txt = new TextDecoder().decode(u8); let m;
        while ((m = re.exec(txt))) pos.push(+m[1], +m[2], +m[3]);
      } else throw new Error('Not a readable STL');
    }
    pos = pos.slice(0, pos.length - pos.length % 9);
    if (!pos.length || pos.some(v => !isFinite(v))) throw new Error('No triangles found');
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i++) { const k = i % 3; if (pos[i] < mn[k]) mn[k] = pos[i]; if (pos[i] > mx[k]) mx[k] = pos[i]; }
    const c = mn.map((v, k) => (v + mx[k]) / 2), a = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i++) a[i] = pos[i] - c[i % 3];
    return { data: a, size: mx.map((v, k) => v - mn[k]), tris: a.length / 9 };
  }
  const b64 = a => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new Float32Array(u.buffer); };

  /* ---------- mesh check + repair (weld, drop bad triangles, fix winding, close holes) ---------- */
  function meshCheck(a, tolIn) {
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < a.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], a[i + k]); mx[k] = Math.max(mx[k], a[i + k]); }
    const diag = Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1, tol = tolIn || Math.max(1e-5, diag * 1e-6);
    const V = [], key = new Map(), q = v => Math.round(v / tol);
    const vid = (x, y, z) => { const k = q(x) + ',' + q(y) + ',' + q(z); let i = key.get(k); if (i === undefined) { i = V.length; V.push([x, y, z]); key.set(k, i); } return i; };
    const T = []; let degenerate = 0, duplicate = 0; const seenT = new Set();
    for (let i = 0; i + 8 < a.length; i += 9) {
      const t = [vid(a[i], a[i + 1], a[i + 2]), vid(a[i + 3], a[i + 4], a[i + 5]), vid(a[i + 6], a[i + 7], a[i + 8])];
      if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) { degenerate++; continue; }
      const A = V[t[0]], B = V[t[1]], C = V[t[2]], n = cross(sub(B, A), sub(C, A)); if (Math.hypot(...n) < tol * tol) { degenerate++; continue; }
      const sk = t.slice().sort((x, y) => x - y).join(','); if (seenT.has(sk)) { duplicate++; continue; } seenT.add(sk); T.push(t);
    }
    const E = new Map(); // undirected edge -> list of [tri, dir]
    T.forEach((t, ti) => { for (let k = 0; k < 3; k++) { const u = t[k], v = t[(k + 1) % 3], ek = u < v ? u + '_' + v : v + '_' + u; (E.get(ek) || E.set(ek, []).get(ek)).push([ti, u < v ? 1 : -1]); } });
    let open = 0, nonManifold = 0, flippedPairs = 0;
    for (const l of E.values()) { if (l.length === 1) open++; else if (l.length > 2) nonManifold++; else if (l[0][1] === l[1][1]) flippedPairs++; }
    return { V, T, E, tol, report: { triangles: a.length / 9 | 0, vertices: V.length, degenerate, duplicate, openEdges: open, nonManifoldEdges: nonManifold, inconsistentEdges: flippedPairs, watertight: !open && !nonManifold && !flippedPairs && !degenerate && !duplicate } };
  }
  function meshRepair(a) {
    const { V, T, E, report: before } = meshCheck(a);
    // 1. consistent winding: flood fill over shared manifold edges, flipping neighbours that disagree
    const flip = new Int8Array(T.length), done = new Uint8Array(T.length), comp = new Int32Array(T.length).fill(-1); let nComp = 0, flipped = 0;
    const adj = T.map(() => []);
    for (const l of E.values()) if (l.length === 2) { adj[l[0][0]].push([l[1][0], l[0][1] === l[1][1]]); adj[l[1][0]].push([l[0][0], l[0][1] === l[1][1]]); }
    for (let s = 0; s < T.length; s++) { if (done[s]) continue; const st = [s]; done[s] = 1; comp[s] = nComp;
      while (st.length) { const t = st.pop(); for (const [n, same] of adj[t]) { if (done[n]) continue; done[n] = 1; comp[n] = nComp; flip[n] = same ? 1 - flip[t] : flip[t]; st.push(n); } } nComp++; }
    T.forEach((t, i) => { if (flip[i]) { [t[1], t[2]] = [t[2], t[1]]; flipped++; } });
    // 2. close simple holes: walk boundary loops, fan-fill from the loop centre
    const bnd = new Map();
    const cnt = new Map(); T.forEach(t => { for (let k = 0; k < 3; k++) { const u = t[k], v = t[(k + 1) % 3], ek = u < v ? u + '_' + v : v + '_' + u; cnt.set(ek, (cnt.get(ek) || 0) + 1); } });
    T.forEach(t => { for (let k = 0; k < 3; k++) { const u = t[k], v = t[(k + 1) % 3], ek = u < v ? u + '_' + v : v + '_' + u; if (cnt.get(ek) === 1) bnd.set(v, u); } }); // reversed direction for the patch
    let holes = 0, added = 0; const used = new Set();
    for (const s of bnd.keys()) { if (used.has(s)) continue; const loop = []; let v = s, guard = 0;
      while (v !== undefined && !used.has(v) && guard++ < 100000) { used.add(v); loop.push(v); v = bnd.get(v); }
      if (v !== s || loop.length < 3) continue;
      holes++; const c = [0, 1, 2].map(k => loop.reduce((acc, i) => acc + V[i][k], 0) / loop.length); const ci = V.length; V.push(c);
      for (let i = 0; i < loop.length; i++) { T.push([loop[i], loop[(i + 1) % loop.length], ci]); added++; } }
    // 3. per component, make normals point outward (positive signed volume)
    const vol = new Float64Array(nComp + 1);
    T.forEach((t, i) => { const A = V[t[0]], B = V[t[1]], C = V[t[2]]; const v6 = A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0]); vol[i < comp.length ? comp[i] : nComp] += v6; });
    let inverted = 0; for (let k = 0; k < nComp; k++) if (vol[k] < 0) inverted++;
    const out = new Float32Array(T.length * 9); T.forEach((t, i) => { const inv = i < comp.length && vol[comp[i]] < 0; const o = inv ? [t[0], t[2], t[1]] : t; for (let k = 0; k < 3; k++) out.set(V[o[k]], i * 9 + k * 3); });
    const after = meshCheck(out).report;
    return { data: out, before, after, fixed: { removed: before.degenerate + before.duplicate, flipped, holes, holeTriangles: added, shells: nComp, invertedShells: inverted } };
  }
  const exportMeshes = model => { const o = {}; for (const f of model.features) if (f.type === 'mesh' && meshes.has(f.p.ref)) o[f.p.ref] = b64(meshes.get(f.p.ref)); return o; };
  const importMeshes = o => { for (const [k, v] of Object.entries(o || {})) try { meshes.set(k, unb64(v)); } catch (e) {} };

  /* ---------- Primitives (local frame, centred on origin) ---------- */
  const segFor = d => Math.max(16, Math.min(64, Math.round(d * 1.2 / 4) * 4));
  const mk = (pts, ns) => { const vs = pts.map((p, i) => new Vtx(p.slice(), (ns[i] || ns[0]).slice())); const pl = Plane.of(vs); return pl ? new Poly(vs, pl) : null; };
  const area2 = pts => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  const isConvex = pts => { for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], c = pts[(i + 2) % pts.length]; if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -1e-9) return false; } return true; };
  function earClip(pts) {
    const idx = pts.map((_, i) => i), tris = [];
    const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const inTri = (p, a, b, c) => cr(a, b, p) >= -1e-12 && cr(b, c, p) >= -1e-12 && cr(c, a, p) >= -1e-12;
    let guard = 0;
    while (idx.length > 3 && guard++ < 5000) {
      let found = false;
      for (let i = 0; i < idx.length; i++) {
        const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length];
        const a = pts[ia], b = pts[ib], c = pts[ic];
        if (cr(a, b, c) <= 1e-12) continue;
        if (idx.some(j => j !== ia && j !== ib && j !== ic && inTri(pts[j], a, b, c))) continue;
        tris.push([ia, ib, ic]); idx.splice(i, 1); found = true; break;
      }
      if (!found) break;
    }
    if (idx.length === 3) tris.push(idx.slice());
    return tris;
  }
  function cleanPts(pts) {
    let out = [];
    for (const p of pts) { const l = out[out.length - 1]; if (!l || Math.hypot(p[0] - l[0], p[1] - l[1]) > 1e-6) out.push([+p[0], +p[1]]); }
    if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-6) out.pop();
    if (area2(out) < 0) out.reverse();
    return out;
  }
  // Extrude a CCW 2-D outline symmetrically about z = 0. smooth = radial normals (cylinders).
  function prism(pts, h, smooth) {
    pts = cleanPts(pts); if (pts.length < 3) return [];
    const z = h / 2, out = [], up = [0, 0, 1], dn = [0, 0, -1];
    const capTop = [], capBot = [];
    if (isConvex(pts)) { capTop.push(pts.map((_, i) => i)); }
    else for (const t of earClip(pts)) capTop.push(t);
    for (const t of capTop) {
      out.push(mk(t.map(i => [pts[i][0], pts[i][1], z]), [up]));
      out.push(mk(t.slice().reverse().map(i => [pts[i][0], pts[i][1], -z]), [dn]));
    }
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const nf = norm([b[1] - a[1], -(b[0] - a[0]), 0]);
      const na = smooth ? norm([a[0], a[1], 0]) : nf, nb = smooth ? norm([b[0], b[1], 0]) : nf;
      out.push(mk([[a[0], a[1], -z], [b[0], b[1], -z], [b[0], b[1], z], [a[0], a[1], z]], [na, nb, nb, na]));
    }
    return out.filter(Boolean);
  }
  const circle = (r, n) => Array.from({ length: n }, (_, i) => [r * Math.cos(2 * Math.PI * i / n), r * Math.sin(2 * Math.PI * i / n)]);
  function cone(d1, d2, h) {
    const r1 = d1 / 2, r2 = d2 / 2, z = h / 2, n = segFor(Math.max(d1, d2)), out = [];
    const k = (r1 - r2) / h;
    for (let i = 0; i < n; i++) {
      const t0 = 2 * Math.PI * i / n, t1 = 2 * Math.PI * (i + 1) / n;
      const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
      const n0 = norm([c0, s0, k]), n1 = norm([c1, s1, k]);
      const b0 = [r1 * c0, r1 * s0, -z], b1 = [r1 * c1, r1 * s1, -z], u0 = [r2 * c0, r2 * s0, z], u1 = [r2 * c1, r2 * s1, z];
      if (r2 <= 1e-9) out.push(mk([b0, b1, [0, 0, z]], [n0, n1, norm([(c0 + c1) / 2, (s0 + s1) / 2, k])]));
      else if (r1 <= 1e-9) out.push(mk([[0, 0, -z], u1, u0], [norm([(c0 + c1) / 2, (s0 + s1) / 2, k]), n1, n0]));
      else out.push(mk([b0, b1, u1, u0], [n0, n1, n1, n0]));
    }
    if (r1 > 1e-9) out.push(mk(circle(r1, n).reverse().map(p => [p[0], p[1], -z]), [[0, 0, -1]]));
    if (r2 > 1e-9) out.push(mk(circle(r2, n).map(p => [p[0], p[1], z]), [[0, 0, 1]]));
    return out.filter(Boolean);
  }
  function sphere(d) {
    const r = d / 2, n = segFor(d), m = n / 2, out = [];
    const P = (i, j) => { const th = 2 * Math.PI * i / n, ph = -Math.PI / 2 + Math.PI * j / m; return [r * Math.cos(ph) * Math.cos(th), r * Math.cos(ph) * Math.sin(th), r * Math.sin(ph)]; };
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      let q = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)];
      if (j === 0) q = [q[0], q[2], q[3]]; else if (j === m - 1) q = [q[0], q[1], q[2]];
      out.push(mk(q, q.map(p => norm(p))));
    }
    return out.filter(Boolean);
  }
  function torus(D, d) {
    const R = D / 2, r = Math.min(d / 2, R - 0.01), n = segFor(D), m = Math.max(12, segFor(d) / 2), out = [];
    const P = (i, j) => { const th = 2 * Math.PI * i / n, ph = 2 * Math.PI * j / m; return [(R + r * Math.cos(ph)) * Math.cos(th), (R + r * Math.cos(ph)) * Math.sin(th), r * Math.sin(ph)]; };
    const N = (i, j) => { const th = 2 * Math.PI * i / n, ph = 2 * Math.PI * j / m; return [Math.cos(ph) * Math.cos(th), Math.cos(ph) * Math.sin(th), Math.sin(ph)]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++)
      out.push(mk([P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)], [N(i, j), N(i + 1, j), N(i + 1, j + 1), N(i, j + 1)]));
    return out.filter(Boolean);
  }

  /* ---------- Features ---------- */
  const TYPES = {
    box: { label: 'Box', p: { w: 20, d: 20, h: 20 }, keys: [['w', 'Width X'], ['d', 'Depth Y'], ['h', 'Height Z']] },
    cylinder: { label: 'Cylinder', p: { d: 20, h: 20 }, keys: [['d', 'Diameter'], ['h', 'Height Z']] },
    sphere: { label: 'Sphere', p: { d: 20 }, keys: [['d', 'Diameter']] },
    cone: { label: 'Cone', p: { d1: 20, d2: 0, h: 20 }, keys: [['d1', 'Base ⌀'], ['d2', 'Top ⌀'], ['h', 'Height Z']] },
    torus: { label: 'Torus', p: { D: 30, d: 6 }, keys: [['D', 'Ring ⌀'], ['d', 'Tube ⌀']] },
    mesh: { label: 'Imported mesh', p: { s: 1 }, keys: [['s', 'Scale']] },
    split: { label: 'Split plane', p: { a: 2, at: 0 }, keys: [['a', 'Axis (0 X · 1 Y · 2 Z)'], ['at', 'Plane at (mm)']] },
    prism: { label: 'Prism', p: { pts: [[0, 10], [-8.66, -5], [8.66, -5]], h: 10 }, keys: [['h', 'Height Z']] },
  };
  const num = (v, d, min) => { v = +v; if (!isFinite(v)) v = d; return min !== undefined ? Math.max(min, v) : v; };
  const r3 = v => Math.round(v * 1000) / 1000;
  function sanitize(f, i) {
    const type = TYPES[f && f.type] ? f.type : 'box', T = TYPES[type], src = (f && (f.p || f.params)) || {};
    const p = {};
    for (const k of Object.keys(T.p)) {
      if (k === 's') { p.s = r3(num(src.s, 1, 0.001)); continue; }
      if (type === 'split') { p.a = Math.min(2, Math.max(0, Math.round(num(src.a, 2)))); p.at = r3(num(src.at, 0)); continue; }
      if (k === 'pts') {
        let pts = Array.isArray(src.pts) ? src.pts.filter(q => Array.isArray(q) && q.length >= 2).map(q => [r3(num(q[0], 0)), r3(num(q[1], 0))]) : [];
        p.pts = pts.length >= 3 ? pts : T.p.pts.map(q => q.slice());
      } else p[k] = r3(num(src[k], T.p[k], k === 'd2' || k === 'd1' ? 0 : 0.05));
    }
    if (type === 'split') p.target = String(src.target || '').replace(/[^\w-]/g, '').slice(0, 24);
    if (type === 'mesh') { p.ref = String(src.ref || '').slice(0, 40); if (['stitch', 'holes', 'wrap', 'rebuild'].includes(src.fix)) p.fix = src.fix; }
    if (type === 'cone' && p.d1 <= 0 && p.d2 <= 0) p.d1 = 10;
    if (type === 'torus' && p.d >= p.D) p.d = p.D * 0.4;
    const v3 = (a, d) => [0, 1, 2].map(k => r3(num(Array.isArray(a) ? a[k] : d, d)));
    return {
      id: String((f && f.id) || 'f' + (i + 1)).replace(/[^\w-]/g, '').slice(0, 24) || 'f' + (i + 1),
      name: String((f && f.name) || T.label).slice(0, 60),
      type, op: type === 'split' ? 'split' : ['add', 'cut', 'new'].includes(f && f.op) ? f.op : 'add', ...(f && f.into && f.op !== 'new' && type !== 'split' ? { into: String(f.into).replace(/[^\w-]/g, '').slice(0, 24) } : {}),
      p, pos: v3(f && f.pos, 0), rot: v3(f && f.rot, 0), hidden: !!(f && f.hidden),
    };
  }
  function sanitizeModel(m) {
    const feats = (m && Array.isArray(m.features) ? m.features : []).slice(0, 2000).map(sanitize);
    const seen = new Set();
    feats.forEach((f, i) => { while (seen.has(f.id)) f.id = 'f' + (i + 1) + '_' + Math.random().toString(36).slice(2, 5); seen.add(f.id); });
    const v3 = (a) => [0, 1, 2].map(k => r3(num(Array.isArray(a) ? a[k] : 0, 0)));
    const pins = (m && Array.isArray(m.pins) ? m.pins : []).slice(0, 99).map((p, i) => ({ n: Math.max(1, Math.round(num(p.n, i + 1))), pt: v3(p.pt), nrm: v3(p.nrm), note: String(p.note || '').slice(0, 500), feat: String(p.feat || '').slice(0, 24) }));
    const rulers = (m && Array.isArray(m.rulers) ? m.rulers : []).slice(0, 99).map((p, i) => ({ n: Math.max(1, Math.round(num(p.n, i + 1))), a: v3(p.a), b: v3(p.b), note: String(p.note || '').slice(0, 300) }));
    const only = m && m.only ? String(m.only).replace(/[^\w-]/g, '').slice(0, 24) : undefined;
    const rb = m && Number.isInteger(m.rollback) && m.rollback >= 0 && m.rollback < feats.length ? m.rollback : undefined;
    return { name: String((m && m.name) || 'Untitled part').slice(0, 60), features: feats, pins, rulers, ...(only ? { only } : {}), ...(rb !== undefined ? { rollback: rb } : {}) };
  }
  // Euler XYZ (degrees), same convention as three.js: R = Rx * Ry * Rz
  function rotMat(rot) {
    const [x, y, z] = rot.map(v => v * Math.PI / 180);
    const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
    const ae = a * e, af = a * f, be = b * e, bf = b * f;
    return [[c * e, -c * f, d], [af + be * d, ae - bf * d, -b * c], [bf - ae * d, be + af * d, a * c]];
  }
  const mul = (R, v) => [R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2], R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2], R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2]];
  function localPolys(f) {
    const p = f.p;
    switch (f.type) {
      case 'box': return prism([[-p.w / 2, -p.d / 2], [p.w / 2, -p.d / 2], [p.w / 2, p.d / 2], [-p.w / 2, p.d / 2]], p.h);
      case 'cylinder': return prism(circle(p.d / 2, segFor(p.d)), p.h, true);
      case 'sphere': return sphere(p.d);
      case 'cone': return cone(p.d1, p.d2, p.h);
      case 'torus': return torus(p.D, p.d);
      case 'prism': return prism(p.pts, p.h);
      case 'mesh': {
        const a = meshes.get(p.ref), out = []; if (!a) return out;
        // inside-out files (negative signed volume) would make every boolean fail: wind them the right way round
        let sv = 0; for (let i = 0; i + 8 < a.length; i += 9) sv += a[i] * (a[i + 4] * a[i + 8] - a[i + 5] * a[i + 7]) - a[i + 1] * (a[i + 3] * a[i + 8] - a[i + 5] * a[i + 6]) + a[i + 2] * (a[i + 3] * a[i + 7] - a[i + 4] * a[i + 6]);
        const fl = sv < 0;
        for (let i = 0; i + 8 < a.length; i += 9) {
          const v0 = [a[i] * p.s, a[i + 1] * p.s, a[i + 2] * p.s], v1 = [a[i + 3] * p.s, a[i + 4] * p.s, a[i + 5] * p.s], v2 = [a[i + 6] * p.s, a[i + 7] * p.s, a[i + 8] * p.s];
          const q = fl ? [v0, v2, v1] : [v0, v1, v2];
          const nn = cross(sub(q[1], q[0]), sub(q[2], q[0])); if (Math.hypot(...nn) < 1e-12) continue;
          const pl = mk(q, [norm(nn)]); if (pl) out.push(pl);
        }
        return out;
      }
    }
    return [];
  }
  const polyCache = new Map();
  function featurePolys(f) {
    const key = JSON.stringify([f.type, f.p, f.pos, f.rot, f.type === 'mesh' ? (meshes.get(f.p.ref) || []).length : 0]);
    let ps = polyCache.get(key);
    if (!ps) {
      const R = rotMat(f.rot), t = f.pos;
      ps = localPolys(f).map(pl => {
        const vs = pl.v.map(v => { const q = mul(R, v.p); return new Vtx([q[0] + t[0], q[1] + t[1], q[2] + t[2]], mul(R, v.n)); });
        return new Poly(vs, new Plane(mul(R, pl.plane.n), 0));
      });
      for (const pl of ps) pl.plane.w = dot(pl.plane.n, pl.v[0].p);
      if (polyCache.size > 600) polyCache.clear();
      polyCache.set(key, ps);
    }
    return ps;
  }
  // Evaluate the feature list in order. Incremental: reuses results for an unchanged prefix.
  let evalCache = [];
  const fkey = f => JSON.stringify(f) + (f.type === 'mesh' ? '#' + (meshes.get(f.p.ref) || []).length : '');
  // Runs of consecutive cuts (or adds) whose shapes don't touch each other are merged into one
  // tool and applied in a single boolean: far fewer BSP rebuilds than one boolean per feature.
  const disjoint = (b, list) => list.every(o => { for (let i = 0; i < 3; i++) if (b.mx[i] < o.mn[i] - EPS || o.mx[i] < b.mn[i] - EPS) return true; return false; });
  // index of the part whose bounding box overlaps (or touches) a shape the most; -1 if it touches none
  function touched(bodies, tb) {
    let best = -1, bv = 0;
    bodies.forEach((b, q) => {
      if (!b.polys.length) return; const bb = b.bb || (b.bb = bbox(b.polys)); let v = 1;
      for (let a = 0; a < 3; a++) { const o = Math.min(bb.mx[a], tb.mx[a]) - Math.max(bb.mn[a], tb.mn[a]) + 0.02; if (o <= 0) { v = 0; break; } v *= o; }
      if (v > bv) { bv = v; best = q; }
    });
    return best;
  }
  // Per-part result cache: each part carries a key for the chain of operations that built it. Editing one feature
  // only changes the keys of the parts it reaches, so every other part's booleans come straight from the cache.
  const opCache = new Map();
  const hk = s => { let h = 0x811c9dc5, h2 = 0x1234567; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h = Math.imul(h ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519); } return (h >>> 0).toString(36) + (h2 >>> 0).toString(36); };
  const cached = (k, fn) => { let v = opCache.get(k); if (v) { opCache.delete(k); opCache.set(k, v); return v; } v = fn(); opCache.set(k, v); if (opCache.size > 600) opCache.delete(opCache.keys().next().value); return v; };
  function evaluate(model, onStep) {
    const feats = model.rollback !== undefined ? model.features.slice(0, model.rollback) : model.features; // timeline roll-back
    let bodies = [], start = 0;
    for (let i = 0; i < feats.length; i++) {
      const ce = evalCache[i];
      if (ce && ce.key === fkey(feats[i])) { if (ce.bodies) { bodies = ce.bodies; start = i + 1; } } else break;
    }
    evalCache.length = start;
    let i = start;
    while (i < feats.length) {
      const f = feats[i]; if (onStep) onStep(i, feats.length, f.name);
      if (f.type === 'split') { // cut one part into two along a plane: the low side keeps the part, the high side becomes a new part
        let k = bodies.findIndex(b => b.id === f.p.target); if (k < 0) k = bodies.length - 1;
        if (!f.hidden && k >= 0 && bodies[k].polys.length) {
          const b = bodies[k], bb = bbox(b.polys), ax = f.p.a, lo = bb.mn.map(v => v - 10), hi = bb.mx.map(v => v + 10);
          const box = (l, h) => featurePolys({ type: 'box', p: { w: h[0] - l[0], d: h[1] - l[1], h: h[2] - l[2] }, pos: [0, 1, 2].map(q => (l[q] + h[q]) / 2), rot: [0, 0, 0] });
          const hiLo = lo.slice(), loHi = hi.slice(); hiLo[ax] = f.p.at; loHi[ax] = f.p.at;
          const fk = fkey(f), kA = hk(b.k + '|sA|' + fk), kB = hk(b.k + '|sB|' + fk), A = cached(kA, () => subtract(b.polys, box(hiLo, hi))), B = cached(kB, () => subtract(b.polys, box(lo, loHi)));
          bodies = [...bodies.slice(0, k), { ...b, polys: A, bb: null, k: kA }, { name: f.name, id: f.id, polys: B, feats: [f.id], k: kB }, ...bodies.slice(k + 1)];
        }
        evalCache[i] = { key: fkey(f), bodies }; i++; continue;
      }
      const ps = f.hidden ? [] : featurePolys(f);
      if (!ps.length) { evalCache[i] = { key: fkey(f), bodies }; i++; continue; }
      let tool = ps.slice(), j = i + 1;
      if (f.op !== 'new' && !(f.op === 'add' && bodies.length > 1)) { // adds into one of several parts are resolved one at a time
        const boxes = [bbox(ps)];
        while (j < feats.length && j - i < 300) {
          const g = feats[j]; if (g.op !== f.op || g.hidden || (g.into || '') !== (f.into || '')) break;
          const gp = featurePolys(g); if (!gp.length) break;
          const gb = bbox(gp); if (!disjoint(gb, boxes)) break;
          boxes.push(gb); tool = tool.concat(gp); j++;
        }
      }
      const ids = feats.slice(i, j).map(g => g.id), bk = feats.slice(i, j).map(fkey).join('&');
      if (f.op === 'cut') { // a cut with "into" only cuts that part (e.g. a socket in the lid must not eat the pin of the base); otherwise it cuts every part it reaches
        const only = f.into ? bodies.findIndex(b => b.id === f.into) : -1, k = only >= 0 ? only : touched(bodies, bbox(tool));
        bodies = bodies.map((b, q) => { if (only >= 0 && q !== only) return b; const nk = hk(b.k + '|c|' + bk); return { ...b, polys: cached(nk, () => subtract(b.polys, tool)), k: nk, bb: null, feats: q === k ? [...(b.feats || []), ...ids] : b.feats }; }); }
      else if (f.op === 'new' || !bodies.length) bodies = [...bodies, { name: f.name, id: f.id, polys: tool, feats: ids, k: hk('n|' + bk) }];
      else {
        // join the part named by "into", else the part this shape touches, else the most recent part
        let k = f.into ? bodies.findIndex(b => b.id === f.into) : -1;
        if (k < 0 && bodies.length > 1) k = touched(bodies, bbox(tool));
        if (k < 0) k = bodies.length - 1;
        const t = bodies[k], nk = hk(t.k + '|a|' + bk); bodies = bodies.map((b, q) => q === k ? { ...t, polys: cached(nk, () => union(t.polys, tool)), k: nk, bb: null, feats: [...(t.feats || []), ...ids] } : b);
      }
      for (let k = i; k < j; k++) evalCache[k] = { key: fkey(feats[k]), bodies: k === j - 1 ? bodies : null };
      i = j;
    }
    if (model.only) { const o = bodies.filter(b => b.id === model.only); if (o.length) return o; }
    return bodies;
  }

  /* ---------- Measurement + exporters ---------- */
  // number of separate solid pieces in a part (polygons connected through shared corners/edges)
  const shellCache = new WeakMap();
  function shells(polys) { if (shellCache.has(polys)) return shellCache.get(polys); const r = shells_(polys); shellCache.set(polys, r); return r; }
  function shells_(polys) {
    // separate solid pieces: polygons are connected when they share a corner OR a corner of one lies on an edge
    // of the other (booleans leave T-junctions, so shared corners alone would report false "loose pieces")
    const n = polys.length; if (!n) return 0;
    const par = new Int32Array(n).map((_, i) => i), find = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; }, uni = (a, b) => { a = find(a); b = find(b); if (a !== b) par[a] = b; };
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const p of polys) for (const v of p.v) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v.p[k]); mx[k] = Math.max(mx[k], v.p[k]); }
    const diag = Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1, tol = Math.max(1e-5, diag * 1e-6), cs = Math.max(diag / 64, tol * 10);
    const cell = (x, y, z) => Math.floor((x - mn[0]) / cs) + ',' + Math.floor((y - mn[1]) / cs) + ',' + Math.floor((z - mn[2]) / cs);
    const vkey = new Map(), grid = new Map();
    polys.forEach((p, i) => {
      for (const v of p.v) { const k = Math.round(v.p[0] / tol) + ',' + Math.round(v.p[1] / tol) + ',' + Math.round(v.p[2] / tol); const o = vkey.get(k); if (o === undefined) vkey.set(k, i); else uni(o, i); }
      for (let j = 0; j < p.v.length; j++) {
        const a = p.v[j].p, b = p.v[(j + 1) % p.v.length].p;
        const lo = [0, 1, 2].map(k => Math.floor((Math.min(a[k], b[k]) - tol - mn[k]) / cs)), hi = [0, 1, 2].map(k => Math.floor((Math.max(a[k], b[k]) + tol - mn[k]) / cs));
        if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > 4096) continue;
        for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const k = x + ',' + y + ',' + z; (grid.get(k) || grid.set(k, []).get(k)).push([i, a, b]); }
      }
    });
    polys.forEach((p, i) => { for (const v of p.v) { const q = v.p, es = grid.get(cell(q[0], q[1], q[2])); if (!es) continue;
      for (const [j, a, b] of es) { if (find(j) === find(i)) continue; const d = sub(b, a), L = dot(d, d) || 1, t = Math.max(0, Math.min(1, dot(sub(q, a), d) / L)); const w = [a[0] + d[0] * t - q[0], a[1] + d[1] * t - q[1], a[2] + d[2] * t - q[2]]; if (dot(w, w) < tol * tol * 4) uni(i, j); } } });
    // count shells with positive volume; inside-out shells are hollow pockets inside a solid, not loose pieces
    const vol = new Map(); polys.forEach((p, i) => { const r = find(i); let v = 0; for (let j = 1; j < p.v.length - 1; j++) v += dot(p.v[0].p, cross(p.v[j].p, p.v[j + 1].p)); vol.set(r, (vol.get(r) || 0) + v / 6); });
    let k = 0; for (const v of vol.values()) if (v > tol * diag * diag * 0.01) k++; return Math.max(1, k);
  }
  function tris(polys, fn) { for (const p of polys) for (let i = 1; i < p.v.length - 1; i++) fn(p.v[0], p.v[i], p.v[i + 1], p); }
  function stats(bodies) {
    let vol = 0, n = 0; const all = [];
    for (const b of bodies) { tris(b.polys, (a, c, d) => { vol += dot(a.p, cross(c.p, d.p)) / 6; n++; }); all.push(...b.polys); }
    const bb = all.length ? bbox(all) : null;
    return { volume: vol, triangles: n, size: bb ? bb.mx.map((v, i) => v - bb.mn[i]) : [0, 0, 0], min: bb ? bb.mn : [0, 0, 0], max: bb ? bb.mx : [0, 0, 0] };
  }
  function stl(bodies, name) {
    let n = 0; for (const b of bodies) tris(b.polys, () => n++);
    const buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
    const head = ('Partsmith ' + name).slice(0, 79);
    for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i) & 127);
    dv.setUint32(80, n, true);
    let o = 84;
    for (const b of bodies) tris(b.polys, (a, c, d) => {
      const nn = norm(cross(sub(c.p, a.p), sub(d.p, a.p)));
      for (const v of [nn, a.p, c.p, d.p]) for (let k = 0; k < 3; k++) { dv.setFloat32(o, v[k], true); o += 4; }
      o += 2;
    });
    return new Uint8Array(buf);
  }
  function obj(bodies, name) {
    const L = ['# Partsmith export: ' + name, '# units: millimetres, Z up'];
    let vi = 1;
    const f6 = x => (Math.round(x * 1e5) / 1e5).toString();
    bodies.forEach((b, bi) => {
      L.push('o ' + (b.name || 'Body ' + (bi + 1)).replace(/\s+/g, '_'));
      for (const p of b.polys) {
        for (const v of p.v) L.push('v ' + v.p.map(f6).join(' '));
        for (const v of p.v) L.push('vn ' + v.n.map(f6).join(' '));
        L.push('f ' + p.v.map((_, k) => (vi + k) + '//' + (vi + k)).join(' '));
        vi += p.v.length;
      }
    });
    return L.join('\n') + '\n';
  }
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const utf8 = s => new TextEncoder().encode(s);
  function zip(files) { // [{name, data: string|Uint8Array}] -> Uint8Array, stored (no compression)
    const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const parts = [], central = []; let off = 0;
    for (const f of files) {
      const nm = utf8(f.name), data = typeof f.data === 'string' ? utf8(f.data) : f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
      h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), nm, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), nm);
      off += 30 + nm.length + data.length;
    }
    const csize = central.reduce((s, a) => s + a.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
    const all = [...parts, ...central, new Uint8Array(e.buffer)], out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
    let o = 0; for (const a of all) { out.set(a, o); o += a.length; }
    return out;
  }

  /* ---------- Flat triangle data (what the worker sends back) ---------- */
  function meshData(polys, name) {
    const pos = [], nor = [];
    tris(polys, (a, b, c) => { for (const v of [a, b, c]) { pos.push(v.p[0], v.p[1], v.p[2]); nor.push(v.n[0], v.n[1], v.n[2]); } });
    const k = p => Math.round(p[0] * 1e3) + ',' + Math.round(p[1] * 1e3) + ',' + Math.round(p[2] * 1e3), m = new Map(), ed = [], cos = Math.cos(32 * Math.PI / 180);
    for (const p of polys) for (let i = 0; i < p.v.length; i++) {
      const a = p.v[i].p, b = p.v[(i + 1) % p.v.length].p, ka = k(a), kb = k(b);
      if (ka === kb) continue;
      const key = ka < kb ? ka + '|' + kb : kb + '|' + ka, o = m.get(key);
      if (o) { if (dot(o, p.plane.n) < cos) ed.push(...a, ...b); m.delete(key); } else m.set(key, p.plane.n);
    }
    const out = { name, pos: new Float32Array(pos), nor: new Float32Array(nor), edges: new Float32Array(ed) };
    out.stats = statsTris([out]);
    return out;
  }
  function statsTris(list) {
    let vol = 0, n = 0; const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const b of list) { const P = b.pos; for (let i = 0; i + 8 < P.length; i += 9) {
      const ax = P[i], ay = P[i + 1], az = P[i + 2], bx = P[i + 3], by = P[i + 4], bz = P[i + 5], cx = P[i + 6], cy = P[i + 7], cz = P[i + 8];
      vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6; n++;
      for (let j = 0; j < 9; j++) { const v = P[i + j], q = j % 3; if (v < mn[q]) mn[q] = v; if (v > mx[q]) mx[q] = v; } } }
    const ok = n > 0;
    return { volume: vol, triangles: n, size: ok ? mx.map((v, i) => v - mn[i]) : [0, 0, 0], min: ok ? mn : [0, 0, 0], max: ok ? mx : [0, 0, 0] };
  }
  function stlTris(list, name) {
    let n = 0; for (const b of list) n += b.pos.length / 9;
    const buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf), head = ('Partsmith ' + name).slice(0, 79);
    for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i) & 127);
    dv.setUint32(80, n, true); let o = 84;
    for (const b of list) { const P = b.pos; for (let i = 0; i + 8 < P.length; i += 9) {
      const a = [P[i], P[i + 1], P[i + 2]], c = [P[i + 3], P[i + 4], P[i + 5]], d = [P[i + 6], P[i + 7], P[i + 8]], nn = norm(cross(sub(c, a), sub(d, a)));
      for (const v of [nn, a, c, d]) for (let k = 0; k < 3; k++) { dv.setFloat32(o, v[k], true); o += 4; }
      o += 2; } }
    return new Uint8Array(buf);
  }
  function objTris(list, name) {
    const L = ['# Partsmith export: ' + name, '# units: millimetres, Z up'], f6 = x => (Math.round(x * 1e5) / 1e5).toString(); let vi = 1;
    list.forEach((b, bi) => {
      L.push('o ' + (b.name || 'Body ' + (bi + 1)).replace(/\s+/g, '_'));
      for (let i = 0; i < b.pos.length; i += 3) { L.push('v ' + f6(b.pos[i]) + ' ' + f6(b.pos[i + 1]) + ' ' + f6(b.pos[i + 2])); L.push('vn ' + f6(b.nor[i]) + ' ' + f6(b.nor[i + 1]) + ' ' + f6(b.nor[i + 2])); }
      for (let i = 0; i < b.pos.length / 9; i++, vi += 3) L.push(`f ${vi}//${vi} ${vi + 1}//${vi + 1} ${vi + 2}//${vi + 2}`);
    });
    return L.join('\n') + '\n';
  }
  // Runs inside the Web Worker
  function workerMain() {
    self.onmessage = e => {
      const { id, model, meshes: ms, layout } = e.data;
      try {
        for (const k in ms) meshes.set(k, ms[k]);
        let lastP = 0; const bodies = evaluate(model, (i, n, name) => { const t = Date.now(); if (t - lastP > 250) { lastP = t; self.postMessage({ id, progress: { i, n, name } }); } }), pack = bs => bs.filter(b => b.polys.length).map(b => Object.assign(meshData(b.polys, b.name), { id: b.id, feats: b.feats || [b.id], pieces: shells(b.polys) }));
        const out = { id, bodies: pack(bodies), layout: layout ? pack(printLayout(layout.sel ? bodies.filter(b => layout.sel.includes(b.id)) : bodies, layout.gap, layout.bed, layout.orient)) : null };
        const tr = []; for (const b of [...out.bodies, ...(out.layout || [])]) tr.push(b.pos.buffer, b.nor.buffer, b.edges.buffer);
        self.postMessage(out, tr);
      } catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
    };
  }

  /* ---------- Fusion 360 script ---------- */
  const PY_LIB = `# -*- coding: utf-8 -*-
import adsk.core, adsk.fusion, traceback

CM = 0.1  # Partsmith works in mm; the Fusion API works in cm
VI = adsk.core.ValueInput
P3 = adsk.core.Point3D
OPS = adsk.fusion.FeatureOperations


def _coll(*items):
    c = adsk.core.ObjectCollection.create()
    for it in items:
        c.add(it)
    return c


class Builder:
    def __init__(self, design):
        self.design = design
        self.root = design.rootComponent
        self.feats = self.root.features
        self.bodies = []
        self.errors = []
        self.count = 0

    def param(self, name, mm, comment):
        expr = '{} mm'.format(mm)
        try:
            ups = self.design.userParameters
            p = ups.itemByName(name)
            if p:
                p.expression = expr
            else:
                ups.add(name, VI.createByString(expr), 'mm', comment)
            return name
        except Exception:
            return expr

    def _sketch(self, plane, label):
        s = self.root.sketches.add(plane)
        s.name = label
        return s

    def _xz(self, s, x, z):
        return s.modelToSketchSpace(P3.create(x * CM, 0, z * CM))

    def _poly(self, s, pts):
        L = s.sketchCurves.sketchLines
        first = L.addByTwoPoints(pts[0], pts[1])
        last = first
        for p in pts[2:]:
            last = L.addByTwoPoints(last.endSketchPoint, p)
        L.addByTwoPoints(last.endSketchPoint, first.startSketchPoint)

    def _extrude(self, s, expr):
        ext = self.feats.extrudeFeatures
        ei = ext.createInput(s.profiles.item(0), OPS.NewBodyFeatureOperation)
        ei.setSymmetricExtent(VI.createByString(expr), True)
        return ext.add(ei).bodies.item(0)

    def _revolve(self, s):
        rev = self.feats.revolveFeatures
        ri = rev.createInput(s.profiles.item(0), self.root.zConstructionAxis, OPS.NewBodyFeatureOperation)
        ri.setAngleExtent(False, VI.createByString('360 deg'))
        return rev.add(ri).bodies.item(0)

    def _dim_rect(self, s, lines, ew, ed):
        pts = [lines.item(i).startSketchPoint for i in range(lines.count)]
        a = pts[0]
        far = max(pts[1:], key=lambda p: a.geometry.distanceTo(p.geometry))
        diag = s.sketchCurves.sketchLines.addByTwoPoints(a, far)
        diag.isConstruction = True
        gc = s.geometricConstraints
        try:
            gc.addMidPoint(s.originPoint, diag)
        except Exception:
            pass
        H = adsk.fusion.DimensionOrientations.HorizontalDimensionOrientation
        V = adsk.fusion.DimensionOrientations.VerticalDimensionOrientation
        done_w = done_d = False
        for i in range(lines.count):
            ln = lines.item(i)
            g0 = ln.startSketchPoint.geometry
            g1 = ln.endSketchPoint.geometry
            horiz = abs(g0.y - g1.y) < 1e-7
            try:
                if horiz:
                    gc.addHorizontal(ln)
                else:
                    gc.addVertical(ln)
            except Exception:
                pass
            mx, my = (g0.x + g1.x) / 2, (g0.y + g1.y) / 2
            if horiz and not done_w:
                dm = s.sketchDimensions.addDistanceDimension(ln.startSketchPoint, ln.endSketchPoint, H, P3.create(mx, my - 0.6, 0))
                dm.parameter.expression = ew
                done_w = True
            elif not horiz and not done_d:
                dm = s.sketchDimensions.addDistanceDimension(ln.startSketchPoint, ln.endSketchPoint, V, P3.create(mx + 0.6, my, 0))
                dm.parameter.expression = ed
                done_d = True

    # ---- primitives, all centred on the origin, Z up ----
    def box(self, label, pw, w, pd, d, ph, h):
        s = self._sketch(self.root.xYConstructionPlane, label)
        lines = s.sketchCurves.sketchLines.addCenterPointRectangle(P3.create(0, 0, 0), P3.create(w * CM / 2, d * CM / 2, 0))
        ew = self.param(pw, w, label + ' width (X)')
        ed = self.param(pd, d, label + ' depth (Y)')
        try:
            self._dim_rect(s, lines, ew, ed)
        except Exception:
            pass
        return self._extrude(s, self.param(ph, h, label + ' height (Z)'))

    def cylinder(self, label, pd, dia, ph, h):
        s = self._sketch(self.root.xYConstructionPlane, label)
        c = s.sketchCurves.sketchCircles.addByCenterRadius(P3.create(0, 0, 0), dia * CM / 2)
        ed = self.param(pd, dia, label + ' diameter')
        try:
            s.geometricConstraints.addCoincident(c.centerSketchPoint, s.originPoint)
            dm = s.sketchDimensions.addDiameterDimension(c, P3.create(dia * CM * 0.6, dia * CM * 0.6, 0))
            dm.parameter.expression = ed
        except Exception:
            pass
        return self._extrude(s, self.param(ph, h, label + ' height (Z)'))

    def prism(self, label, pts, ph, h):
        s = self._sketch(self.root.xYConstructionPlane, label)
        self._poly(s, [P3.create(x * CM, y * CM, 0) for x, y in pts])
        return self._extrude(s, self.param(ph, h, label + ' height (Z)'))

    def sphere(self, label, dia):
        r = dia / 2.0
        s = self._sketch(self.root.xZConstructionPlane, label)
        a = s.sketchCurves.sketchArcs.addByThreePoints(self._xz(s, 0, -r), self._xz(s, r, 0), self._xz(s, 0, r))
        s.sketchCurves.sketchLines.addByTwoPoints(a.startSketchPoint, a.endSketchPoint)
        return self._revolve(s)

    def cone(self, label, d1, d2, h):
        r1, r2, z = d1 / 2.0, d2 / 2.0, h / 2.0
        pts = [(0, -z)]
        if r1 > 0:
            pts.append((r1, -z))
        if r2 > 0:
            pts.append((r2, z))
        pts.append((0, z))
        s = self._sketch(self.root.xZConstructionPlane, label)
        self._poly(s, [self._xz(s, x, zz) for x, zz in pts])
        return self._revolve(s)

    def torus(self, label, D, d):
        s = self._sketch(self.root.xZConstructionPlane, label)
        s.sketchCurves.sketchCircles.addByCenterRadius(self._xz(s, D / 2.0, 0), d * CM / 2)
        return self._revolve(s)

    def _repair_mesh(self, body, fix, label):
        # Fusion Mesh workspace > Repair (API: MeshRepairFeatures, March 2024+)
        try:
            T = adsk.fusion.MeshRepairTypes
            kind = {'stitch': 'StitchAndRemoveMeshRepairType', 'holes': 'CloseHolesMeshRepairType', 'wrap': 'WrapMeshRepairType', 'rebuild': 'RebuildMeshRepairType'}[fix]
            mr = self.feats.meshRepairFeatures
            ri = mr.createInput(body)
            ri.meshRepairType = getattr(T, kind)
            mr.add(ri)
            self.errors.append('{}: repaired in Fusion ({})'.format(label, fix))
        except Exception:
            self.errors.append('{}: automatic Fusion repair unavailable; use Mesh > Prepare > Repair ({})'.format(label, fix))

    def mesh(self, label, rel, fix=None):
        import os
        path = os.path.join(os.path.dirname(os.path.realpath(__file__)), rel)
        try:
            bf = self.feats.baseFeatures.add()
            bf.startEdit()
            try:
                ml = self.root.meshBodies.add(path, adsk.fusion.MeshUnits.MillimeterMeshUnit, bf)
            finally:
                bf.finishEdit()
            try:
                ml.item(0).name = label
            except Exception:
                pass
            if fix:
                self._repair_mesh(ml.item(0), fix, label)
            self.count += 1
            self.errors.append('{}: imported as a mesh body (not joined or cut)'.format(label))
        except Exception:
            self.errors.append('{}: mesh import failed; use Insert > Insert Mesh on {}'.format(label, rel))

    # ---- placement + boolean ----
    def _place(self, body, pl):
        o, x, y, z = pl
        m = adsk.core.Matrix3D.create()
        m.setWithCoordinateSystem(P3.create(o[0] * CM, o[1] * CM, o[2] * CM),
                                  adsk.core.Vector3D.create(*x), adsk.core.Vector3D.create(*y), adsk.core.Vector3D.create(*z))
        mf = self.feats.moveFeatures
        try:
            mi = mf.createInput2(_coll(body))
            mi.defineAsFreeMove(m)
        except Exception:
            mi = mf.createInput(_coll(body), m)
        mf.add(mi)

    def _combine(self, target, tool, op, keep):
        cf = self.feats.combineFeatures
        ci = cf.createInput(target, _coll(tool))
        ci.operation = op
        ci.isKeepToolBodies = keep
        cf.add(ci)

    def split(self, label, idx, axis, at):
        try:
            body = self.bodies[idx]
            base = [self.root.yZConstructionPlane, self.root.xZConstructionPlane, self.root.xYConstructionPlane][axis]
            planes = self.root.constructionPlanes
            pi = planes.createInput()
            pi.setByOffset(base, VI.createByReal(at * CM))
            pl = planes.add(pi)
            pl.name = label
            o = pl.geometry.origin
            if abs([o.x, o.y, o.z][axis] - at * CM) > 1e-6:  # offset direction flipped on this plane
                pl.deleteMe()
                pi = planes.createInput()
                pi.setByOffset(base, VI.createByReal(-at * CM))
                pl = planes.add(pi)
                pl.name = label
            sf = self.feats.splitBodyFeatures
            res = sf.add(sf.createInput(body, pl, True))
            parts = [res.bodies.item(i) for i in range(res.bodies.count)]
            key = lambda bd: [bd.boundingBox.minPoint.x, bd.boundingBox.minPoint.y, bd.boundingBox.minPoint.z][axis]
            parts.sort(key=key)
            if len(parts) >= 2:
                parts[1].name = label
                self.bodies[idx:idx + 1] = [parts[0], parts[1]]
            self.count += 1
        except Exception:
            self.errors.append('{}: {}'.format(label, traceback.format_exc().strip().splitlines()[-1]))

    def keep_only(self, idx):
        for i, bd in enumerate(list(self.bodies)):
            if i != idx and bd and bd.isValid:
                try:
                    self.feats.removeFeatures.add(bd)
                except Exception:
                    pass

    def run(self, label, op, make, pl, into=None):
        try:
            body = make()
            if pl:
                self._place(body, pl)
            body.name = label
            if op == 'cut':
                targets = [self.bodies[into]] if into is not None and 0 <= into < len(self.bodies) else list(self.bodies)
                n = len(targets)
                for i, t in enumerate(targets):
                    try:
                        self._combine(t, body, OPS.CutFeatureOperation, i < n - 1)
                    except Exception:
                        pass
                if body.isValid:
                    self.feats.removeFeatures.add(body)
            elif op == 'add' and self.bodies:
                tgt = self.bodies[into] if into is not None and 0 <= into < len(self.bodies) else self.bodies[-1]
                self._combine(tgt, body, OPS.JoinFeatureOperation, False)
            else:
                self.bodies.append(body)
            self.count += 1
        except Exception:
            self.errors.append('{}: {}'.format(label, traceback.format_exc().strip().splitlines()[-1]))
`;
  const slug = s => { let t = String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 22); if (!t || !/^[a-z]/.test(t)) t = 'p_' + t; return t; };
  const fmt = x => { const v = Math.round(x * 1e4) / 1e4; return (Object.is(v, -0) ? 0 : v).toString(); };
  const py = s => JSON.stringify(String(s));
  function fusionScript(model, owners) { // owners: feature id -> part id, from evaluate()
    const used = new Set();
    const pn = (f, k) => { let n = slug(f.name) + '_' + k; if (used.has(n)) n = slug(f.name) + '_' + f.id.replace(/\W/g, '') + '_' + k; used.add(n); return py(n); };
    const out = [], parts = []; // track parts like evaluate() does, to address bodies by index in Fusion
    const pyIndex = id => { const k = parts.findIndex(x => x.id === id); const j = k < 0 ? parts.length - 1 : k; return parts[j] && parts[j].mesh ? -1 : parts.slice(0, j).filter(x => !x.mesh).length; };
    for (const f of model.features) {
      if (!f.hidden && f.type === 'split') {
        const idx = pyIndex(f.p.target);
        if (idx < 0) { out.push(`    # split of a mesh part is not supported in Fusion: ${f.name.replace(/[\r\n]/g, ' ')}`); continue; }
        out.push(`    b.split(${py(f.name)}, ${idx}, ${f.p.a}, ${fmt(f.p.at)})`);
        let k = parts.findIndex(x => x.id === f.p.target); if (k < 0) k = parts.length - 1;
        parts.splice(k + 1, 0, { id: f.id }); continue;
      }
      if (!f.hidden && f.op !== 'cut' && (f.op === 'new' || !parts.length)) parts.push({ id: f.id, mesh: f.type === 'mesh' });
      if (f.hidden) { out.push(`    # hidden in Partsmith, skipped: ${f.name.replace(/[\r\n]/g, ' ')}`); continue; }
      const p = f.p, L = py(f.name);
      let make;
      switch (f.type) {
        case 'box': make = `b.box(${L}, ${pn(f, 'w')}, ${fmt(p.w)}, ${pn(f, 'd')}, ${fmt(p.d)}, ${pn(f, 'h')}, ${fmt(p.h)})`; break;
        case 'cylinder': make = `b.cylinder(${L}, ${pn(f, 'dia')}, ${fmt(p.d)}, ${pn(f, 'h')}, ${fmt(p.h)})`; break;
        case 'sphere': make = `b.sphere(${L}, ${fmt(p.d)})`; break;
        case 'cone': make = `b.cone(${L}, ${fmt(p.d1)}, ${fmt(p.d2)}, ${fmt(p.h)})`; break;
        case 'torus': make = `b.torus(${L}, ${fmt(p.D)}, ${fmt(p.d)})`; break;
        case 'mesh': out.push(`    b.mesh(${L}, ${py('meshes/' + f.id + '.stl')}${f.p.fix ? ', ' + py(f.p.fix) : ''})`); continue;
        case 'prism': make = `b.prism(${L}, [${cleanPts(p.pts).map(q => `(${fmt(q[0])}, ${fmt(q[1])})`).join(', ')}], ${pn(f, 'h')}, ${fmt(p.h)})`; break;
      }
      const moved = f.pos.some(v => Math.abs(v) > 1e-9) || f.rot.some(v => Math.abs(v) > 1e-9);
      let pl = 'None';
      if (moved) {
        const R = rotMat(f.rot), col = j => `(${fmt(R[0][j])}, ${fmt(R[1][j])}, ${fmt(R[2][j])})`;
        pl = `((${f.pos.map(fmt).join(', ')}), ${col(0)}, ${col(1)}, ${col(2)})`;
      }
      const into = f.op === 'add' && owners && owners[f.id] ? pyIndex(owners[f.id]) : f.op === 'cut' && f.into && parts.some(x => x.id === f.into) ? pyIndex(f.into) : -1;
      out.push(`    b.run(${L}, ${py(f.op)}, lambda: ${make}, ${pl}${into >= 0 ? ', ' + into : ''})`);
    }
    if (model.only) { const k = parts.findIndex(x => x.id === model.only); if (k >= 0 && !parts[k].mesh) out.push(`    b.keep_only(${parts.slice(0, k).filter(x => !x.mesh).length})`); }
    return `${PY_LIB}

MODEL_NAME = ${py(model.name)}


def build(b):
${out.length ? out.join('\n') : '    pass'}


def run(context):
    ui = None
    try:
        app = adsk.core.Application.get()
        ui = app.userInterface
        app.documents.add(adsk.core.DocumentTypes.FusionDesignDocumentType)
        design = adsk.fusion.Design.cast(app.activeProduct)
        design.designType = adsk.fusion.DesignTypes.ParametricDesignType
        try:
            app.activeDocument.name = MODEL_NAME
        except Exception:
            pass
        b = Builder(design)
        build(b)
        try:
            app.activeViewport.fit()
        except Exception:
            pass
        msg = '{} features rebuilt for "{}".'.format(b.count, MODEL_NAME)
        if b.errors:
            msg += '\\n\\nSkipped:\\n' + '\\n'.join(b.errors)
        msg += '\\n\\nChange sizes in Modify > Change Parameters.'
        ui.messageBox(msg, 'Partsmith import')
    except Exception:
        if ui:
            ui.messageBox('Partsmith import failed:\\n{}'.format(traceback.format_exc()))
`;
  }
  const manifest = name => JSON.stringify({ autodeskProduct: 'Fusion360', type: 'script', author: 'Partsmith', description: { '': 'Rebuilds ' + name + ' as parametric Fusion features' }, supportedOS: 'windows|mac', editEnabled: true }, null, 2);

  // Print layout: each body dropped to z=0, centred and laid out in rows on the bed.
  const ORIENTS = [[0, 0, 0], [180, 0, 0], [90, 0, 0], [-90, 0, 0], [0, 90, 0], [0, -90, 0]];
  function rotateBody(b, rot) {
    const R = rotMat(rot);
    return { ...b, polys: b.polys.map(p => new Poly(p.v.map(v => new Vtx(mul(R, v.p), mul(R, v.n))), new Plane(mul(R, p.plane.n), p.plane.w))) };
  }
  // Area resting on the bed (downward faces at min z)
  function bedArea(polys) {
    const z0 = bbox(polys).mn[2]; let a = 0;
    tris(polys, (x, y, z, p) => { if (p.plane.n[2] < -0.999 && Math.abs(x.p[2] - z0) < 0.01) a += Math.hypot(...cross(sub(y.p, x.p), sub(z.p, x.p))) / 2; });
    return a;
  }
  function autoOrient(b) {
    let best = b, bestA = -1, bestR = ORIENTS[0];
    for (const r of ORIENTS) { const c = r === ORIENTS[0] ? b : rotateBody(b, r), a = bedArea(c.polys); if (a > bestA + 1e-6) { best = c; bestA = a; bestR = r; } }
    return { ...best, orient: bestR, bedArea: bestA };
  }
  function printLayout(bodies, gap = 6, bedW = 220, orient = true) {
    const items = bodies.filter(b => b.polys.length).map(b => orient ? autoOrient(b) : b).map(b => ({ b, bb: bbox(b.polys) }));
    let x = 0, y = 0, rowH = 0; const out = [];
    for (const it of items) {
      const w = it.bb.mx[0] - it.bb.mn[0], d = it.bb.mx[1] - it.bb.mn[1];
      if (x > 0 && x + w > bedW) { x = 0; y += rowH + gap; rowH = 0; }
      const t = [x - it.bb.mn[0], y - it.bb.mn[1], -it.bb.mn[2]];
      out.push({ ...it.b, polys: it.b.polys.map(p => new Poly(p.v.map(v => new Vtx([v.p[0] + t[0], v.p[1] + t[1], v.p[2] + t[2]], v.n.slice())), new Plane(p.plane.n.slice(), p.plane.w + dot(p.plane.n, t)))) });
      x += w + gap; rowH = Math.max(rowH, d);
    }
    // centre the whole plate on the origin
    if (out.length) {
      const bb = bbox(out.flatMap(b => b.polys)), c = [(bb.mn[0] + bb.mx[0]) / 2, (bb.mn[1] + bb.mx[1]) / 2, 0];
      for (const b of out) for (const p of b.polys) { for (const v of p.v) { v.p[0] -= c[0]; v.p[1] -= c[1]; } p.plane.w -= dot(p.plane.n, c); }
    }
    return out;
  }

  return { meshData, statsTris, stlTris, objTris, workerMain, meshes, parseMesh, exportMeshes, importMeshes, shells, localBool, meshCheck: a => meshCheck(a).report, meshRepair, printLayout, autoOrient, TYPES, sanitize, sanitizeModel, evaluate, featurePolys, stats, stl, obj, zip, crc32, fusionScript, manifest, slug, rotMat, tris };
})();
if (typeof module !== 'undefined') module.exports = Core;
