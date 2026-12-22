/* The 3D keyboard, modelled on the real Impact 80: case, key wells, sculpted caps, light bar and the light around the sides.
   It draws only when something changes. The real, invisible HTML keys lie on top of the caps, so mouse, keyboard and
   screen readers use those. Lengths are in key units (19.05 mm): x to the right, y up, z towards the user. */
const CASE = { w: 19.07, h: 7.35, x: .41, y: .55, bar: [17.25, 3.6, 1, .17] };
const LOOKS = {
  black: { name: 'Ultra Black', case: '#2b2c30', wall: '#1a1a1d', rows: ['#7b7e79', '#6a6d6a', '#5a5c5c', '#4a4c4e', '#3c3d41', '#303135'], shine: true },
  sunset: { name: 'Sunset', case: '#f0f4fa', wall: '#c9ccd1', alpha: '#f6f7f8', mod: '#bdd7e3', accent: '#d8704a', ink: ['#d8704a', '#d8704a', '#fbeee8'] },
  forest: { name: 'Forest', case: '#e9efe5', wall: '#bfc4b8', alpha: '#f4f5ef', mod: '#b3b4a2', accent: '#5e7d6b', ink: ['#26282a', '#26282a', '#1a2420'] },
  mist: { name: 'Mist', case: '#f1f4f9', wall: '#c3c5c8', alpha: '#f6f7f9', mod: '#4b4d56', accent: '#5d6c95', ink: ['#4b4d56', '#eceef2', '#eceef2'] },
};
const board3d = (() => {
  const rgb = h => [1, 3, 5].map(i => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2);
  const group = ([y, x, w, , c]) => y === 0 && x === 0 || w === 6.25 || y === 3.25 && w === 2.25 || x > 15 && y > 4 ? 2 : x > 15 || y === 0 && c > 4 && c < 9 || w > 1 && !(y === 2.25 && w === 1.5 && x > 9) || y === 5.25 ? 1 : 0;

  /* ---------- small matrix helpers, column by column ---------- */
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const rotX = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; };
  const rotY = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };
  const move = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const size = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
  const apply = (m, [x, y, z]) => { const v = [0, 1, 2, 3].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]); return [v[0] / v[3], v[1] / v[3]]; };

  /* ---------- shapes ---------- */
  const STEPS = 5, ROUND = (STEPS + 1) * 4;
  // One closed outline of a rounded rectangle. Every outline has the same number of points, so two of them make a wall.
  const outline = (x0, x1, z0, z1, r, y) => [[x1 - r, z1 - r, 0], [x0 + r, z1 - r, 1], [x0 + r, z0 + r, 2], [x1 - r, z0 + r, 3]].flatMap(([x, z, q]) =>
    Array.from({ length: STEPS + 1 }, (_, i) => { const a = (q + i / STEPS) * Math.PI / 2; return [x + Math.cos(a) * r, y, z + Math.sin(a) * r]; }));
  function mesh() {
    const pos = [], idx = [];
    return {
      pos, idx,
      rings(list, close) {
        const base = pos.length; for (const r of list) pos.push(...r);
        for (let k = 0; k + 1 < list.length; k++) for (let i = 0; i < ROUND; i++) { const a = base + k * ROUND + i, b = base + k * ROUND + (i + 1) % ROUND; idx.push(a, a + ROUND, b, b, a + ROUND, b + ROUND); }
        if (close) { const l = base + (list.length - 1) * ROUND; pos.push(close); for (let i = 0; i < ROUND; i++) idx.push(l + i, pos.length - 1, l + (i + 1) % ROUND); }
      },
      quad(a, b, c, d) { const n = pos.length; pos.push(a, b, c, d); idx.push(n, n + 1, n + 2, n, n + 2, n + 3); },
      // Normals are averaged over neighbouring faces, which makes the bevels look round.
      data() {
        const n = pos.map(() => [0, 0, 0]);
        for (let i = 0; i < idx.length; i += 3) {
          const [a, b, c] = [pos[idx[i]], pos[idx[i + 1]], pos[idx[i + 2]]], u = [0, 1, 2].map(k => b[k] - a[k]), v = [0, 1, 2].map(k => c[k] - a[k]);
          const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
          for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) n[idx[i + k]][j] += f[j];
        }
        return new Float32Array(pos.flatMap((p, i) => { const l = Math.hypot(...n[i]) || 1; return [...p, n[i][0] / l, n[i][1] / l, n[i][2] / l]; }));
      },
    };
  }
  function capMesh(w) {
    const m = mesh(), h = (w - .05) / 2, ring = (y, side, back, front, r) => outline(-h + side, h - side, -.475 + back, .475 - front, r, y);
    m.rings([ring(0, 0, 0, 0, .07), ring(.12, .02, .012, .035, .08), ring(.4, .08, .045, .135, .1), ring(.44, .095, .055, .15, .1), ring(.462, .115, .075, .17, .09), ring(.468, .145, .105, .2, .07), ring(.468, .16, .12, .215, .06)], [0, .468, -.05]);
    return m;
  }
  // The wells that hold the keys. The case top is everything around them, cut into rectangles.
  const WELLS = [[0, 0, 1, 1], [2, 0, 4, 1], [6.5, 0, 4, 1], [11, 0, 4, 1], [15.25, 0, 3, 1], [0, 1.25, 15, 5], [15.25, 1.25, 3, 2], [16.25, 4.25, 1, 1], [15.25, 5.25, 3, 1]].map(([x, y, w, h]) => [x + CASE.x - .04, y + CASE.y - .04, x + w + CASE.x + .04, y + h + CASE.y + .04]);
  const EDGE = .27, DEEP = -.34;
  function caseMesh() {
    const m = mesh(), W = CASE.w, H = CASE.h;
    const xs = [...new Set([EDGE, W - EDGE, ...WELLS.flatMap(w => [w[0], w[2]])])].sort((a, b) => a - b), zs = [...new Set([EDGE, H - EDGE, ...WELLS.flatMap(w => [w[1], w[3]])])].sort((a, b) => a - b);
    const hole = (i, j) => { const x = (xs[i] + xs[i + 1]) / 2, z = (zs[j] + zs[j + 1]) / 2; return WELLS.some(w => x > w[0] && x < w[2] && z > w[1] && z < w[3]); };
    for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < zs.length; j++) {
      const [x0, x1, z0, z1] = [xs[i], xs[i + 1], zs[j], zs[j + 1]];
      if (!hole(i, j)) { m.quad([x0, 0, z0], [x0, 0, z1], [x1, 0, z1], [x1, 0, z0]); continue; }
      if (!hole(i - 1, j)) m.quad([x0, 0, z0], [x0, DEEP, z0], [x0, DEEP, z1], [x0, 0, z1]);
      if (!hole(i + 1, j)) m.quad([x1, 0, z1], [x1, DEEP, z1], [x1, DEEP, z0], [x1, 0, z0]);
      if (!hole(i, j - 1)) m.quad([x1, 0, z0], [x1, DEEP, z0], [x0, DEEP, z0], [x0, 0, z0]);
      if (!hole(i, j + 1)) m.quad([x0, 0, z1], [x0, DEEP, z1], [x1, DEEP, z1], [x1, 0, z1]);
    }
    const o = (d, r, y) => outline(d, W - d, d, H - d, r, y);
    m.rings([o(0, .37, -.1), o(.012, .36, -.03), o(.05, .33, .02), o(.1, .3, .035), o(EDGE - .08, .2, .035), o(EDGE - .05, .16, 0), o(EDGE, .001, 0)]);
    // The wall from below: a slope out from the smaller base, the groove with the light, then straight up.
    m.rings([o(.3, .3, -1.5), o(.02, .36, -.82)]); m.rings([o(.02, .36, -.82), o(.035, .36, -.78), o(.035, .36, -.66), o(0, .37, -.62)]); m.rings([o(0, .37, -.62), o(0, .37, -.1)]);
    return m;
  }

  /* ---------- shaders ---------- */
  const VERT = `#version 300 es
    in vec3 pos; in vec3 nor; uniform mat4 view; uniform mat3 turn; uniform vec3 at; out vec3 p; out vec3 n; out vec3 world;
    void main(){ p=pos; n=nor; world=turn*(pos+at); gl_Position=view*vec4(pos+at,1.); }`;
  const FRAG = `#version 300 es
    precision highp float; in vec3 p; in vec3 n; in vec3 world; out vec4 o;
    uniform int kind; uniform mat3 turn; uniform vec3 base, wall, ink, lit, side, eye; uniform vec2 half_, cell; uniform vec4 size_; uniform float dish, rainbow, sideRainbow, front, shine, desk; uniform sampler2D text;
    vec3 hue(float h){ return pow(clamp(abs(mod(h*6.+vec3(0,4,2),6.)-3.)-1.,0.,1.),vec3(1.6)); }
    vec3 shade(vec3 c, vec3 N, float gloss){
      vec3 L=normalize(vec3(-.35,.9,.42)), V=normalize(eye-world); float d=max(dot(N,L),0.), fill=max(dot(N,normalize(vec3(.6,.35,.5))),0.);
      return c*(.22+.66*d+.34*fill)+gloss*pow(max(dot(N,normalize(L+V)),0.),26.)*vec3(.09);
    }
    vec3 back(float x){ return rainbow>0.?hue(x/size_.x*.85)*rainbow:lit; }
    vec3 rim(float x){ return sideRainbow>0.?hue(x/size_.x*.85)*sideRainbow:side; }
    float box(vec2 q, vec2 b, float r){ vec2 d=abs(q)-b+r; return length(max(d,0.))+min(max(d.x,d.y),0.)-r; }
    void put(vec3 c, float a){ o=vec4(pow(min(c,1.),vec3(1./2.2)),a); }
    void main(){
      vec3 N=normalize(turn*normalize(n));
      if(kind==0){                                          // a key cap, slightly hollow from left to right
        N=normalize(turn*normalize(n+vec3(-dish*p.x/(half_.x*half_.x)*smoothstep(.9,1.,n.y),0.,0.)));
        vec2 uv; float on;
        if(front>.5){ uv=vec2(p.x/1.6+.5,(.55-p.y)/.6); on=step(.5,n.z)*step(p.y,.42); }
        else { uv=vec2((p.x+half_.x)/1.6,(p.z+.36)/.6); on=step(.8,n.y); }
        vec2 inside=step(vec2(.004),uv)*step(uv,vec2(.996));
        float t=on*inside.x*inside.y*texture(text,(cell+uv)/vec2(8.,11.)).r, low=1.-clamp(p.y/.42,0.,1.);
        vec3 c=shade(base*(1.-.45*low*low),N,1.);
        c+=lit*(pow(low,2.5)*.75*(1.-max(n.y,0.))+base*.10);   // the light under a cap climbs its sides
        float glow=max(max(lit.r,lit.g),lit.b);
        c=mix(c,mix(shade(ink,N,0.),lit*1.25+.05*glow,shine*min(1.,glow*3.)),t); put(c,1.);
      } else if(kind==1){                                   // the case
        float deep=step(p.y,-.001)*step(-.36,p.y)*step(${EDGE.toFixed(2)},min(min(p.x,p.z),min(size_.x-p.x,size_.y-p.z)));
        vec3 c=shade(mix(base,wall,smoothstep(-.08,-.3,p.y)),N,.6);
        if(deep>.5) c=c*.35+back(p.x)*.5*clamp(-p.y/.34,0.,1.);
        else if(p.y<-.1&&n.z<.55){                          // the light is on the back, left and right, and thins out towards the front
          float thin=mix(.075,.0,smoothstep(size_.y*.35,size_.y*.88,p.z)), d=abs(p.y+.72)-thin;
          vec3 s=rim(p.x); float show=1.-smoothstep(size_.y*.8,size_.y*.9,p.z);
          c+=s*show*exp(-max(d,0.)*11.)*.45; c=mix(c,s*1.15+.12*max(max(s.r,s.g),s.b),show*(1.-smoothstep(-.012,.012,d))*step(.02,max(max(s.r,s.g),s.b)));
        }
        put(c,1.);
      } else if(kind==2){                                   // the plate under a key
        float d=length(p.xz/half_); put(base*.05+lit*mix(1.,.55,d),1.);
      } else if(kind==3){                                   // the light bar
        float d=box(p.xz,half_,half_.y), g=max(max(lit.r,lit.g),lit.b), a=1.-smoothstep(-.012,.012,d);
        vec3 c=mix(base*.45,lit*1.15+.12*g,min(1.,g*4.)); float halo=exp(-max(d,0.)*9.)*.55*(1.-smoothstep(.25,.4,d));
        vec3 f=pow(min(mix(lit,c,a),1.),vec3(1./2.2)); float al=max(a,halo*min(1.,g*2.)); o=vec4(f*al,al);
      } else {                                              // shadow and side light on the desk
        vec2 q=p.xz-size_.xy*.5; float d=box(q,size_.xy*.5-.25,.4), s=exp(-max(d,0.)*1.5)*desk;
        float reach=exp(-max(box(q-vec2(0.,-.5),size_.xy*.5-vec2(.1,.6),.5),0.)*.85)*(1.-smoothstep(size_.y*.55,size_.y*1.25,p.z));
        float fade=1.-smoothstep(.1,1.9,max(d,0.)); vec3 g=pow(rim(clamp(p.x,0.,size_.x)),vec3(1./2.2))*reach*.62*fade; float m=max(max(g.r,g.g),g.b);
        o=vec4(g,min(1.,s*fade+m*.75));
      }
    }`;

  /* ---------- drawing ---------- */
  const canvas = document.createElement('canvas'), still = matchMedia('(prefers-reduced-motion: reduce)'), night = matchMedia('(prefers-color-scheme: dark)');
  canvas.setAttribute('aria-hidden', true);
  let gl, prog, U, caps, body, flat, tex, stage = null, plane = null, pose = null, frame = 0, last = 0, legends = '';
  const blank = () => ({ lit: [0, 0, 0], litTo: [0, 0, 0], wait: 0, base: [0, 0, 0], ink: [1, 1, 1], down: 0, downTo: 0 });
  const keys = BOARD.map(blank), bar = blank(), rim = blank(), rain = { back: 0, side: 0 }, look = { id: '', shine: 0 };
  const lean = { yaw: { at: 0, to: 0, v: 0 }, pitch: { at: 0, to: 0, v: 0 } };

  function start() {
    gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' }); if (!gl) return false;
    const part = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src.trim()); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(prog, s); };
    prog = gl.createProgram(); part(gl.VERTEX_SHADER, VERT); part(gl.FRAGMENT_SHADER, FRAG); gl.bindAttribLocation(prog, 0, 'pos'); gl.bindAttribLocation(prog, 1, 'nor'); gl.linkProgram(prog); gl.useProgram(prog);
    U = new Proxy({}, { get: (t, n) => t[n] ??= gl.getUniformLocation(prog, n) });
    const load = m => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, m.data(), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(m.idx), gl.STATIC_DRAW);
      return { vao, n: m.idx.length };
    };
    const rect = (x0, x1, z0, z1) => { const m = mesh(); m.quad([x0, 0, z0], [x0, 0, z1], [x1, 0, z1], [x1, 0, z0]); return load(m); };
    caps = {}; for (const [, , w] of BOARD) caps[w] ??= { cap: load(capMesh(w)), plate: rect(-w / 2 - .04, w / 2 + .04, -.54, .54) };
    body = load(caseMesh()); flat = { bar: rect(-1, 1, -.6, .6), desk: rect(-6, CASE.w + 6, -6, CASE.h + 6) };
    tex = gl.createTexture(); legends = ''; gl.enable(gl.DEPTH_TEST); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return true;
  }
  // All legends share one picture, a cell of 1.6 x 0.6 key units each.
  function drawLegends(texts, shine) {
    const id = JSON.stringify([texts, shine]); if (id === legends || !gl) return; legends = id;
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true }), W = 256, H = 96; c.width = W * 8; c.height = H * 11; g.fillStyle = '#fff';
    texts.forEach((t, i) => {
      if (!t) return;
      const w = BOARD[i][2], room = Math.min(W - 8, (w - (shine ? .24 : .42)) * 160), x0 = i % 8 * W, y0 = Math.floor(i / 8) * H;
      let px = t.length === 1 ? shine ? 34 : 50 : 32, lines = [t]; const font = () => { g.font = `600 ${px}px "Segoe UI Variable Text","Segoe UI",sans-serif`; }, wide = () => Math.max(...lines.map(l => g.measureText(l).width));
      font(); if (wide() > room && t.includes(' ')) { const s = t.split(' '), cut = Math.ceil(s.length / 2); lines = [s.slice(0, cut).join(' '), s.slice(cut).join(' ')]; px = shine ? 24 : 31; font(); }
      while (px > 15 && wide() > room) { px--; font(); }
      g.save(); g.beginPath(); g.rect(x0, y0, W, H); g.clip(); g.textBaseline = 'middle'; g.textAlign = shine || lines[0].length === 1 && w === 1 ? 'center' : 'left';
      const x = shine ? x0 + W / 2 : g.textAlign === 'center' ? x0 + room / 2 + 1 : x0 + 3, mid = shine ? y0 + H * .47 : y0 + H * .46;
      lines.forEach((l, k) => g.fillText(l, x, mid + (k - (lines.length - 1) / 2) * px * 1.02)); g.restore();
    });
    gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); const e = gl.getExtension('EXT_texture_filter_anisotropic'); if (e) gl.texParameterf(gl.TEXTURE_2D, e.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  }
  // Moves everything one step towards where it should be. Returns whether something is still on its way.
  function advance(dt, now) {
    let busy = false; const jump = still.matches;
    const ease = (from, to, speed) => { const v = jump ? to : from + (to - from) * (1 - Math.exp(-dt * speed)); if (Math.abs(v - to) < .003) return to; busy = true; return v; };
    for (const k of [...keys, bar, rim]) {
      if (k.wait > now && !jump) { busy = true; continue; }
      for (let i = 0; i < 3; i++) k.lit[i] = ease(k.lit[i], k.litTo[i], 18);
      k.down = ease(k.down, k.downTo, k.downTo > k.down ? 45 : 20);
    }
    for (const a of Object.values(lean)) {
      if (jump && !turning) { a.at = a.to; a.v = 0; continue; }
      a.v += ((a.to - a.at) * 130 - a.v * 20) * dt; a.at += a.v * dt;
      if (Math.abs(a.to - a.at) < .0004 && Math.abs(a.v) < .001) { a.at = a.to; a.v = 0; } else busy = true;
    }
    return busy;
  }
  const BASE = 1.5, DIST = 60;
  const camera = (yaw, pitch) => mul(move(0, 0, -DIST), mul(rotX(pitch), rotY(yaw)));
  const lens = (() => { const n = 5, f = 120; return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]; })();
  // Zooms and centers the case so it fills the picture. It zooms out while a turned keyboard needs more room.
  function fit(aspect) {
    const box = (yaw, pitch, fill) => {
      const m = mul(lens, mul(camera(yaw, pitch), move(-CASE.w / 2, 0, -CASE.h / 2))), pts = [];
      for (const x of [0, CASE.w]) for (const z of [0, CASE.h]) for (const y of [.4, -BASE]) pts.push(apply(m, [x, y, z]));
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, s: Math.min(2 * fill / (x1 - x0), 2 * fill / aspect / (y1 - y0)) };
    };
    const rest = box(pose.yaw, pose.pitch, pose.fill), at = box(pose.yaw + lean.yaw.at, pose.pitch + lean.pitch.at, .98), s = Math.min(rest.s, at.s);
    return mul(move(-at.x * s, -at.y * s * aspect, 0), size(s, s * aspect, 1));
  }
  function draw(now) {
    frame = 0; if (!stage?.isConnected || !stage.clientWidth || gl.isContextLost()) { last = 0; return; }
    const busy = advance(last ? Math.min(.04, (now - last) / 1000) : .016, now); last = busy ? now : 0;
    const w = stage.clientWidth, h = stage.clientHeight, dpr = Math.min(2, devicePixelRatio), pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    const fitted = fit(w / h);
    const turn = mul(rotX(pose.pitch + lean.pitch.at), rotY(pose.yaw + lean.yaw.at)), view = mul(mul(fitted, mul(lens, move(0, 0, -DIST))), mul(turn, move(-CASE.w / 2, 0, -CASE.h / 2)));
    const rot = [turn[0], turn[1], turn[2], turn[4], turn[5], turn[6], turn[8], turn[9], turn[10]], L = LOOKS[look.id], f3 = (n, v) => gl.uniform3fv(U[n], v), f1 = (n, v) => gl.uniform1f(U[n], v), f2 = (n, a, b) => gl.uniform2f(U[n], a, b);
    const show = (kind, m, x, y, z) => { gl.uniform1i(U.kind, kind); gl.uniform3f(U.at, x, y, z); gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0); };
    gl.viewport(0, 0, pw, ph); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(U.view, false, view); gl.uniformMatrix3fv(U.turn, false, rot); gl.uniform3f(U.eye, 0, 0, DIST); gl.uniform4f(U.size_, CASE.w, CASE.h, 0, 0);
    f1('desk', night.matches ? .75 : .3); f1('front', L.shine ? look.front : 0); f1('shine', look.shine * look.front); f3('side', rim.lit); f1('sideRainbow', rain.side); f1('rainbow', rain.back);
    gl.enable(gl.BLEND); gl.depthMask(false); show(4, flat.desk, 0, -BASE, 0); gl.depthMask(true); gl.disable(gl.BLEND);
    f3('base', rgb(L.case)); f3('wall', rgb(L.wall)); f3('lit', look.mean); show(1, body, 0, 0, 0);
    BOARD.forEach(([y, x, kw], i) => {
      const k = keys[i], cx = x + CASE.x + kw / 2, cz = y + CASE.y + .5;
      f3('lit', k.lit); f3('base', rgb(L.case)); f2('half_', kw / 2, .5); show(2, caps[kw].plate, cx, DEEP, cz);
      f3('base', k.base); f3('ink', k.ink); f1('dish', kw > 3 ? 0 : .045); f2('half_', kw / 2 - .205, .5); f2('cell', i % 8, Math.floor(i / 8)); show(0, caps[kw].cap, cx, -.06 - k.down * .17, cz);
    });
    const [bx, bz, bw, bh] = CASE.bar; gl.enable(gl.BLEND); f3('lit', bar.lit); f3('base', rgb(L.case)); f2('half_', bw / 2, bh / 2); show(3, flat.bar, bx + CASE.x + bw / 2, .012, bz + CASE.y); gl.disable(gl.BLEND);
    // Lay the HTML keys over the caps with the same camera.
    const pxw = 1000 / CASE.w, over = mul(mul(size(w / 2, -h / 2, 1), move(1, -1, 0)), mul(view, [1 / pxw, 0, 0, 0, 0, 0, 1 / pxw, 0, 0, 1, 0, 0, 0, .4, 0, 1]));
    plane.style.transform = `matrix3d(${[...over].map(v => +v.toFixed(7)).join()})`;
    if (busy) request();
  }
  let resting = false;
  const request = () => { if (gl && !frame && !resting) frame = requestAnimationFrame(draw); };

  /* ---------- turning it with the mouse ---------- */
  let turning = null, turned = false;
  addEventListener('pointerdown', e => {
    const k = e.target.closest?.('.k'); turned = false; if (!stage?.contains(e.target)) return;
    if (k && stage.contains(k)) { const i = [...plane.querySelectorAll('.k')].indexOf(k); keys[i].downTo = 1; request(); addEventListener('pointerup', () => { keys[i].downTo = keys[i].held ? 1 : 0; request(); }, { once: true }); }
    if (pose.free && !e.button) turning = { x: e.clientX, y: e.clientY };
  });
  addEventListener('pointermove', e => {
    if (!stage || !pose.free || !gl) return;
    if (turning) {
      const dx = e.clientX - turning.x, dy = e.clientY - turning.y; if (Math.hypot(dx, dy) > 6) turned = true;
      if (turned) { lean.yaw.to = clamp(dx * .006, -1.2, 1.2); lean.pitch.to = clamp(dy * .005, -.6, .6); request(); }
      return;
    }
    const b = stage.getBoundingClientRect(), on = stage.contains(e.target) && !still.matches, y = on ? ((e.clientX - b.left) / b.width - .5) * .16 : 0, p = on ? ((e.clientY - b.top) / b.height - .5) * .1 : 0;
    if (y !== lean.yaw.to || p !== lean.pitch.to) { lean.yaw.to = y; lean.pitch.to = p; request(); }
  });
  for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => { if (turning) { turning = null; lean.yaw.to = lean.pitch.to = 0; request(); } });
  // Letting go after a turn is not a click on a light.
  addEventListener('click', e => { if (turned && stage?.contains(e.target)) { turned = false; e.stopPropagation(); e.preventDefault(); } }, true);
  canvas.addEventListener('webglcontextlost', e => e.preventDefault()); canvas.addEventListener('webglcontextrestored', () => { const l = legends; start(); if (l) drawLegends(...JSON.parse(l)); request(); });
  night.addEventListener('change', request); new ResizeObserver(() => request()).observe(document.body); addEventListener('resize', request);

  return {
    // Shows the keyboard in a page. `front` keeps the legends of the black version on the front of the caps, as on the real one.
    mount(el, how) {
      if (gl === undefined && !start()) return;
      if (!gl) return;
      if (stage !== el) { stage = el; plane = el.querySelector('.board'); el.classList.add('live'); el.prepend(canvas); for (const a of Object.values(lean)) a.at = a.to = a.v = 0; }
      pose = how; look.front = how.front ? 1 : 0; request();
    },
    // One entry for each key: text, light, held down, selected. Colors are '#rrggbb', strength is 0 to 1.
    set({ id, texts, back, logo, side, sweep, mean }) {
      if (!gl) return;
      const L = LOOKS[id] ?? LOOKS.black, now = performance.now(), power = (c, p) => rgb(c).map(v => v * p);
      look.id = LOOKS[id] ? id : 'black'; look.shine = L.shine ? 1 : 0; look.mean = power(mean.color, mean.p);
      BOARD.forEach((b, i) => {
        const k = keys[i], t = back[i], g = group(b), row = Math.max(0, Math.round(b[0]));
        const pick = t.selected && (L.shine ? ['#ffffff', '#17171a'] : ['#17171a', '#ffffff']);
        k.litTo = power(t.color, t.p); k.wait = sweep ? now + b[1] * 14 : 0; k.held = t.down; k.downTo = t.down ? 1 : 0;
        k.base = rgb(pick ? pick[0] : L.shine ? L.rows[row] : [L.alpha, L.mod, L.accent][g]); k.ink = rgb(pick ? pick[1] : L.shine ? '#e6e6e6' : L.ink[g]);
        if (pick) k.litTo = [0, 0, 0];
      });
      bar.litTo = power(logo.color, logo.p); rim.litTo = power(side.color, side.p); rain.side = side.rainbow ? side.p : 0; rain.back = mean.rainbow ? mean.p : 0;
      drawLegends(texts, !!(L.shine && look.front)); request();
    },
    // Stops drawing before the window is hidden, and draws again when it is shown.
    rest(yes) { resting = yes; if (yes) { cancelAnimationFrame(frame); frame = 0; last = 0; } else request(); },
    get on() { return !!gl; },
  };
})();
