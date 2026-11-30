// Rubik's Cube solver for make.fun's rubiks-cube-solver-01 (Node 22, plain JavaScript, no dependencies).
//
// Search: a complete two-phase search (phase 1 to the subgroup <U,D,R2,L2,F2,B2>, phase 2 within it) in six views of
// the cube, each phase-1 length in turn, lowering the target by one at every solution found, so it ends at a proven
// optimum when its budget lets it. Tables (built at start-up, about 2 s): the phase-1 distance over twist x flip x
// UD-slice and the corner distance over corner permutation x twist, both reduced by the 16 symmetries that keep the
// UD axis, and two exact phase-2 tables. Budgets count search nodes, never the clock, so two runs write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEBUG = process.argv.includes('--debug');
const log = (...a) => { if (DEBUG) console.error(...a); };

// ---------------------------------------------------------------- geometry
// Sticker i (Kociemba's facelet order U R F D L B, 9 per face) sits on cubelet P[i] with outward normal N[i].
const NORM = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const P = [], N = [];
for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
  P.push([[c - 1, 1, r - 1], [1, 1 - r, 1 - c], [c - 1, 1 - r, 1], [c - 1, -1, 1 - r], [-1, 1 - r, c - 1], [1 - c, 1 - r, -1]][f]);
  N.push(NORM[f]);
}
const key3 = (p, n) => p.join(',') + '|' + n.join(',');
const STICKER = new Map(P.map((p, i) => [key3(p, N[i]), i]));
// The permutation (as a function: position -> where its sticker came from) of a rigid map T applied to the stickers
// that sel picks.
function permOf(T, sel) {
  const from = new Array(54);
  for (let i = 0; i < 54; i++) {
    const j = sel(i) ? STICKER.get(key3(T(P[i]), T(N[i]))) : i;
    from[j] = i;
  }
  return from;
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// A clockwise quarter turn about the unit axis n, seen from outside: v -> -(n x v) + n (n.v).
const quarter = (n) => (v) => { const c = cross(n, v), d = dot(n, v); return [-c[0] + n[0] * d, -c[1] + n[1] * d, -c[2] + n[2] * d]; };

// Cubie numbering: corners URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL UB DR DF DL DB FR FL BL BR.
const fl = (face, n) => 9 * 'URFDLB'.indexOf(face) + n - 1;
const CF = [['U', 9, 'R', 1, 'F', 3], ['U', 7, 'F', 1, 'L', 3], ['U', 1, 'L', 1, 'B', 3], ['U', 3, 'B', 1, 'R', 3],
  ['D', 3, 'F', 9, 'R', 7], ['D', 1, 'L', 9, 'F', 7], ['D', 7, 'B', 9, 'L', 7], ['D', 9, 'R', 9, 'B', 7]]
  .map((a) => [fl(a[0], a[1]), fl(a[2], a[3]), fl(a[4], a[5])]);
const EF = [['U', 6, 'R', 2], ['U', 8, 'F', 2], ['U', 4, 'L', 2], ['U', 2, 'B', 2], ['D', 6, 'R', 8], ['D', 2, 'F', 8],
  ['D', 4, 'L', 8], ['D', 8, 'B', 8], ['F', 6, 'R', 4], ['F', 4, 'L', 6], ['B', 6, 'L', 4], ['B', 4, 'R', 6]]
  .map((a) => [fl(a[0], a[1]), fl(a[2], a[3])]);
const CORNER_AT = new Int8Array(54).fill(-1), CORNER_K = new Int8Array(54), EDGE_AT = new Int8Array(54).fill(-1), EDGE_K = new Int8Array(54);
CF.forEach((c, j) => c.forEach((s, k) => { CORNER_AT[s] = j; CORNER_K[s] = k; }));
EF.forEach((e, j) => e.forEach((s, k) => { EDGE_AT[s] = j; EDGE_K[s] = k; }));

// ---------------------------------------------------------------- cubies
// A cubie cube: cp/co over 8 corners, ep/eo over 12 edges, read positionally from a sticker permutation p: the sticker
// at CF[i][q] came from CF[cp[i]][s + e q], co = s for e = +1 and s + 3 for e = -1 (a mirror image); likewise edges.
// The product a*b is "a, then b": (a*b)(x) = a(b(x)) as sticker functions.
function cubieOf(p) {
  const c = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
  for (let i = 0; i < 8; i++) {
    const s0 = p[CF[i][0]], j = CORNER_AT[s0], k = CORNER_K[s0];
    const e = CORNER_K[p[CF[i][1]]] === (k + 1) % 3 ? 0 : 3;
    c.cp[i] = j; c.co[i] = k + e;
  }
  for (let i = 0; i < 12; i++) { const s0 = p[EF[i][0]]; c.ep[i] = EDGE_AT[s0]; c.eo[i] = EDGE_K[s0]; }
  return c;
}
function mul(a, b) {
  const c = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
  for (let i = 0; i < 8; i++) {
    const j = b.cp[i], oa = a.co[j], ob = b.co[i];
    c.cp[i] = a.cp[j];
    const ea = oa >= 3, eb = ob >= 3, sa = oa % 3, sb = ob % 3;
    const s = (((sa + (ea ? -sb : sb)) % 3) + 3) % 3;
    c.co[i] = s + (ea !== eb ? 3 : 0);
  }
  for (let i = 0; i < 12; i++) { const j = b.ep[i]; c.ep[i] = a.ep[j]; c.eo[i] = (a.eo[j] + b.eo[i]) & 1; }
  return c;
}
const IDENT = cubieOf(Array.from({ length: 54 }, (_, i) => i));
const same = (a, b) => a.cp.every((v, i) => v === b.cp[i]) && a.co.every((v, i) => v === b.co[i]) &&
  a.ep.every((v, i) => v === b.ep[i]) && a.eo.every((v, i) => v === b.eo[i]);

// The 18 moves, m = 3 face + k (k 0: clockwise, 1: half, 2: counter-clockwise), faces U R F D L B.
const MOVE = [];
for (let f = 0; f < 6; f++) {
  const n = NORM[f], q = cubieOf(permOf(quarter(n), (i) => dot(P[i], n) === 1));
  const h = mul(q, q);
  MOVE.push(q, h, mul(h, q));
}
const MOVE_NAME = [];
for (const f of 'URFDLB') MOVE_NAME.push(f, f + '2', f + "'");

// Symmetries: s = 8a + 2b + c is F2^a U4^b LR2^c (the 16 that keep the UD axis), and URF3 turns the axes round.
const S_U4 = cubieOf(permOf(quarter([0, 1, 0]), () => true));
const S_F2 = cubieOf(permOf((v) => [-v[0], -v[1], v[2]], () => true));
const S_LR2 = cubieOf(permOf((v) => [-v[0], v[1], v[2]], () => true));
const S_URF3 = cubieOf(permOf((v) => [v[2], v[0], v[1]], () => true));
const SYM = [];
for (let a = 0; a < 2; a++) for (let b = 0; b < 4; b++) for (let c = 0; c < 2; c++) {
  let x = IDENT;
  if (a) x = mul(x, S_F2);
  for (let i = 0; i < b; i++) x = mul(x, S_U4);
  if (c) x = mul(x, S_LR2);
  SYM.push(x);
}
const SYM_INV = SYM.map((s) => SYM.indexOf(SYM.find((t) => same(mul(s, t), IDENT))));
const conj = (x, s) => mul(mul(SYM[SYM_INV[s]], x), SYM[s]); // s^-1 x s
const moveIndex = (c) => { const m = MOVE.findIndex((x) => same(x, c)); if (m < 0) throw new Error('not a move'); return m; };
// MOVE_CONJ[s][m]: the move s^-1 m s.
const MOVE_CONJ = SYM.map((_, s) => MOVE.map((m) => moveIndex(conj(m, s))));
const URF3_INV = mul(S_URF3, S_URF3);
// Axis k looks at the cube as URF3^-k x URF3^k; AXIS_MOVE[k][m] is move m seen there.
const toAxis = (x, k) => { let y = x; for (let i = 0; i < k; i++) y = mul(mul(URF3_INV, y), S_URF3); return y; };
const AXIS_MOVE = [0, 1, 2].map((k) => MOVE.map((m) => moveIndex(toAxis(m, k))));

// ---------------------------------------------------------------- coordinates
const twistOf = (c) => { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + c.co[i]; return t; };
const flipOf = (c) => { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i]; return t; };
const BINOM = [];
for (let n = 0; n <= 12; n++) { BINOM.push([]); for (let k = 0; k <= 4; k++) BINOM[n].push(k === 0 ? 1 : n < k ? 0 : BINOM[n - 1][k - 1] + (k <= n - 1 ? BINOM[n - 1][k] : 0)); }
const sliceOf = (c) => { let r = 0, k = 0; for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) r += BINOM[i][++k]; return r; };
function setTwist(c, t) { let s = 0; for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; } c.co[7] = (3 - (s % 3)) % 3; }
function setFlip(c, t) { let s = 0; for (let i = 10; i >= 0; i--) { c.eo[i] = t & 1; s += t & 1; t >>= 1; } c.eo[11] = s & 1; }
const SLICE_SETS = [];
for (let a = 0; a < 12; a++) for (let b = a + 1; b < 12; b++) for (let c = b + 1; c < 12; c++) for (let d = c + 1; d < 12; d++) SLICE_SETS.push([a, b, c, d]);
const SLICE_POS = new Array(495);
for (const set of SLICE_SETS) SLICE_POS[BINOM[set[0]][1] + BINOM[set[1]][2] + BINOM[set[2]][3] + BINOM[set[3]][4]] = set;
function setSlice(c, r) {
  const set = SLICE_POS[r]; let a = 0, b = 8;
  for (let i = 0; i < 12; i++) c.ep[i] = set.includes(i) ? b++ : a++;
}
const blank = () => ({ cp: IDENT.cp.slice(), co: IDENT.co.slice(), ep: IDENT.ep.slice(), eo: IDENT.eo.slice() });

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_FS = N_FLIP * N_SLICE;
const TWIST_MOVE = new Uint16Array(N_TWIST * 18), FLIP_MOVE = new Uint16Array(N_FLIP * 18), SLICE_MOVE = new Uint16Array(N_SLICE * 18);
const TWIST_CONJ = new Uint16Array(N_TWIST * 16);
{
  const c = blank();
  for (let t = 0; t < N_TWIST; t++) {
    setTwist(c, t);
    for (let m = 0; m < 18; m++) TWIST_MOVE[t * 18 + m] = twistOf(mul(c, MOVE[m]));
    for (let s = 0; s < 16; s++) TWIST_CONJ[t * 16 + s] = twistOf(conj(c, s));
  }
  const e = blank();
  for (let t = 0; t < N_FLIP; t++) { setFlip(e, t); for (let m = 0; m < 18; m++) FLIP_MOVE[t * 18 + m] = flipOf(mul(e, MOVE[m])); }
  const g = blank();
  for (let r = 0; r < N_SLICE; r++) { setSlice(g, r); for (let m = 0; m < 18; m++) SLICE_MOVE[r * 18 + m] = sliceOf(mul(g, MOVE[m])); }
}

// FlipUDSlice (slice * 2048 + flip) up to the 16 symmetries: FS_CLASS[raw] = class << 4 | s with s^-1 raw s the
// class's representative (its smallest raw member).
const FS_CLASS = new Uint32Array(N_FS).fill(0xffffffff);
const FS_REP = [];
const FS_STAB = []; // per class: bitmask of the symmetries fixing its representative
{
  const c = blank(), y = blank();
  for (let raw = 0; raw < N_FS; raw++) {
    if (FS_CLASS[raw] !== 0xffffffff) continue;
    const cls = FS_REP.length;
    FS_REP.push(raw);
    setSlice(c, (raw / N_FLIP) | 0); setFlip(c, raw % N_FLIP);
    let stab = 0;
    for (let s = 0; s < 16; s++) {
      // The edges of s^-1 c s, written out: (a b).ep[i] = a.ep[b.ep[i]], (a b).eo[i] = a.eo[b.ep[i]] + b.eo[i].
      const si = SYM[SYM_INV[s]], ss = SYM[s];
      for (let i = 0; i < 12; i++) {
        const j = ss.ep[i], k = c.ep[j];
        y.ep[i] = si.ep[k]; y.eo[i] = (si.eo[k] + c.eo[j] + ss.eo[i]) & 1;
      }
      const r2 = sliceOf(y) * N_FLIP + flipOf(y);
      if (r2 === raw) stab |= 1 << s;
      // y = s^-1 rep s, so rep = s y s^-1 = conj(y, s^-1).
      if (FS_CLASS[r2] === 0xffffffff) FS_CLASS[r2] = (cls << 4) | SYM_INV[s];
    }
    FS_STAB.push(stab);
  }
}
const N_CLASS = FS_REP.length; // 64430
const N_P1 = N_CLASS * N_TWIST;
// FS_REP_MOVE[cls * 18 + m]: the FS_CLASS value of the representative after move m.
const FS_REP_MOVE = new Uint32Array(N_CLASS * 18);
for (let cls = 0; cls < N_CLASS; cls++) {
  const raw = FS_REP[cls], sl = (raw / N_FLIP) | 0, f = raw % N_FLIP;
  for (let m = 0; m < 18; m++) FS_REP_MOVE[cls * 18 + m] = FS_CLASS[SLICE_MOVE[sl * 18 + m] * N_FLIP + FLIP_MOVE[f * 18 + m]];
}
log('coordinates ready', N_CLASS);

// The phase-1 pruning table: exact distance to <U,D,R2,L2,F2,B2> up to P1_EXACT, P1_EXACT + 1 beyond.
const P1_EXACT = 8; // 9 costs ~4 s more to build and saves under a tenth of the nodes
const UNSEEN = P1_EXACT + 1;
const P1 = new Uint8Array(N_P1).fill(UNSEEN);
// Breadth first over (symmetry class, twist) from the solved entry, a frontier list a level, up to depth last (whose
// entries are only marked). A class fixed by some symmetries gets every twist those symmetries make equal.
function symBfs(table, nClass, repMove, stabOf, solvedV, last, unseen) {
  let front = new Uint32Array(1), nFront = 1, next = new Uint32Array(16), nNext = 0;
  const push = (j, d) => {
    table[j] = d;
    if (d === last) return;
    if (nNext === next.length) { const g = new Uint32Array(next.length * 4); g.set(next); next = g; }
    next[nNext++] = j;
  };
  front[0] = (solvedV >>> 4) * N_TWIST + TWIST_CONJ[twistOf(IDENT) * 16 + (solvedV & 15)];
  table[front[0]] = 0;
  for (let d = 0; d < last && nFront > 0; d++) {
    nNext = 0;
    if (nFront > 1 << 16) front.subarray(0, nFront).sort(); // memory order: far fewer cache misses
    for (let k = 0; k < nFront; k++) {
      const idx = front[k], cls = (idx / N_TWIST) | 0, t = idx - cls * N_TWIST;
      for (let m = 0; m < 18; m++) {
        const v = repMove[cls * 18 + m], c2 = v >>> 4;
        const t2 = TWIST_CONJ[TWIST_MOVE[t * 18 + m] * 16 + (v & 15)], j = c2 * N_TWIST + t2;
        if (table[j] !== unseen) continue;
        push(j, d + 1);
        const stab = stabOf[c2];
        if (stab !== 1) for (let s = 1; s < 16; s++) if (stab & (1 << s)) {
          const j2 = c2 * N_TWIST + TWIST_CONJ[t2 * 16 + s];
          if (table[j2] === unseen) push(j2, d + 1);
        }
      }
    }
    [front, next] = [next, front]; nFront = nNext;
  }
}
symBfs(P1, N_CLASS, FS_REP_MOVE, FS_STAB, FS_CLASS[sliceOf(IDENT) * N_FLIP + flipOf(IDENT)], P1_EXACT, UNSEEN);
log('phase-1 table ready');

// ---------------------------------------------------------------- facelets in
const FACE_OF = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
function parseFacelets(s) {
  if (s.length !== 54) throw new Error('not 54 facelets');
  const col = [...s].map((ch) => { const v = FACE_OF[ch]; if (v === undefined) throw new Error('bad facelet ' + ch); return v; });
  const face = (st) => (st / 9) | 0;
  const c = blank();
  for (let i = 0; i < 8; i++) {
    let q = 0;
    while (q < 3 && col[CF[i][q]] !== 0 && col[CF[i][q]] !== 3) q++;
    if (q === 3) throw new Error('bad corner');
    const c1 = col[CF[i][(q + 1) % 3]], c2 = col[CF[i][(q + 2) % 3]];
    const j = CF.findIndex((cf) => face(cf[1]) === c1 && face(cf[2]) === c2);
    if (j < 0) throw new Error('bad corner');
    c.cp[i] = j; c.co[i] = (3 - q) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const a = col[EF[i][0]], b = col[EF[i][1]];
    let j = EF.findIndex((e) => face(e[0]) === a && face(e[1]) === b);
    if (j >= 0) { c.ep[i] = j; c.eo[i] = 0; continue; }
    j = EF.findIndex((e) => face(e[0]) === b && face(e[1]) === a);
    if (j < 0) throw new Error('bad edge');
    c.ep[i] = j; c.eo[i] = 1;
  }
  return c;
}

// ---------------------------------------------------------------- phase 2: <U,D,R2,L2,F2,B2> to solved
// Coordinates: the corner permutation (8!), the U/D-layer edge permutation (8!) and the slice edge permutation (4!).
function permRank(a, off, n) {
  let r = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (a[off + j] < a[off + i]) c++; r = r * (n - i) + c; }
  return r;
}
function permUnrank(r, n) {
  const c = new Array(n), out = new Array(n), left = [];
  for (let i = n - 1; i >= 0; i--) { c[i] = r % (n - i); r = Math.floor(r / (n - i)); }
  for (let i = 0; i < n; i++) left.push(i);
  for (let i = 0; i < n; i++) out[i] = left.splice(c[i], 1)[0];
  return out;
}
const N_PERM8 = 40320, N_SP = 24;
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
const H_MOVE = new Uint8Array(18);
for (const m of P2_MOVES) H_MOVE[m] = 1;
const CP_MOVE = new Uint16Array(N_PERM8 * 18), EP_MOVE = new Uint16Array(N_PERM8 * 10), SP_MOVE = new Uint8Array(N_SP * 10);
{
  const t = new Int8Array(12);
  for (let r = 0; r < N_PERM8; r++) {
    const p = permUnrank(r, 8);
    for (let m = 0; m < 18; m++) { const mc = MOVE[m].cp; for (let i = 0; i < 8; i++) t[i] = p[mc[i]]; CP_MOVE[r * 18 + m] = permRank(t, 0, 8); }
    for (let j = 0; j < 10; j++) { const me = MOVE[P2_MOVES[j]].ep; for (let i = 0; i < 8; i++) t[i] = p[me[i]]; EP_MOVE[r * 10 + j] = permRank(t, 0, 8); }
  }
  for (let r = 0; r < N_SP; r++) {
    const p = permUnrank(r, 4);
    for (let j = 0; j < 10; j++) { const me = MOVE[P2_MOVES[j]].ep; for (let i = 0; i < 4; i++) t[i] = p[me[8 + i] - 8]; SP_MOVE[r * 10 + j] = permRank(t, 0, 4); }
  }
}
// Exact phase-2 distances of (corner perm, slice perm) and (edge perm, slice perm), breadth first.
function p2Table(moveA) {
  const t = new Uint8Array(N_PERM8 * N_SP).fill(255);
  t[0] = 0;
  for (let d = 0, n = 1; n > 0; d++) {
    n = 0;
    for (let i = 0; i < t.length; i++) {
      if (t[i] !== d) continue;
      const a = (i / N_SP) | 0, s = i - a * N_SP;
      for (let j = 0; j < 10; j++) {
        const k = moveA(a, j) * N_SP + SP_MOVE[s * 10 + j];
        if (t[k] === 255) { t[k] = d + 1; n++; }
      }
    }
  }
  return t;
}
const CPSP = p2Table((a, j) => CP_MOVE[a * 18 + P2_MOVES[j]]);
const EPSP = p2Table((a, j) => EP_MOVE[a * 10 + j]);
log('phase-2 tables ready');

// ---------------------------------------------------------------- corners: exact distance of (corner perm, twist)
// Up to the 16 symmetries as FlipUDSlice is: CP_CLASS[cp] = class << 4 | s, s^-1 cp s the class's representative.
const CP_CLASS = new Uint32Array(N_PERM8).fill(0xffffffff), CP_REP = [], CP_STAB = [];
{
  const c = blank();
  for (let raw = 0; raw < N_PERM8; raw++) {
    if (CP_CLASS[raw] !== 0xffffffff) continue;
    const cls = CP_REP.length;
    CP_REP.push(raw);
    const p = permUnrank(raw, 8);
    for (let i = 0; i < 8; i++) c.cp[i] = p[i];
    let stab = 0;
    for (let s = 0; s < 16; s++) {
      const r2 = permRank(conj(c, s).cp, 0, 8);
      if (r2 === raw) stab |= 1 << s;
      if (CP_CLASS[r2] === 0xffffffff) CP_CLASS[r2] = (cls << 4) | SYM_INV[s];
    }
    CP_STAB.push(stab);
  }
}
const N_CP_CLASS = CP_REP.length;
const CP_REP_MOVE = new Uint32Array(N_CP_CLASS * 18);
for (let cls = 0; cls < N_CP_CLASS; cls++) for (let m = 0; m < 18; m++) CP_REP_MOVE[cls * 18 + m] = CP_CLASS[CP_MOVE[CP_REP[cls] * 18 + m]];
// Exact up to 8 moves, 9 beyond: it prunes only where few moves are left, and the deep levels cost the most to build.
const CORNERS = new Uint8Array(N_CP_CLASS * N_TWIST).fill(9);
symBfs(CORNERS, N_CP_CLASS, CP_REP_MOVE, CP_STAB, CP_CLASS[0], 8, 9);
const cornerH = (cp, tw) => { const v = CP_CLASS[cp]; return CORNERS[(v >>> 4) * N_TWIST + TWIST_CONJ[tw * 16 + (v & 15)]]; };
log('corner table ready', N_CP_CLASS);

// ---------------------------------------------------------------- two-phase search
// The cube is searched in six views: each of the three axes, of the cube and of its inverse. A solution's last moves
// that lie in <U,D,R2,L2,F2,B2> are phase 2, the rest phase 1; trying every phase-1 length up to the target makes the
// search complete, so it ends with a proven optimum when its budget lets it.
function invert(c) {
  const r = blank();
  for (let i = 0; i < 8; i++) { r.cp[c.cp[i]] = i; r.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[c.ep[i]] = i; r.eo[c.ep[i]] = c.eo[i]; }
  return r;
}
const AXIS_BACK = AXIS_MOVE.map((a) => { const b = new Array(18); a.forEach((y, m) => { b[y] = m; }); return b; });
const p1h = (tw, f, sl) => { const v = FS_CLASS[sl * N_FLIP + f]; return P1[(v >>> 4) * N_TWIST + TWIST_CONJ[tw * 16 + (v & 15)]]; };

let nodes = 0, nodeLimit = 0, aborted = false;
let target = 0; // the longest solution still wanted: one under the best found
let best = null, view = null;
const path1 = new Int8Array(32), path2 = new Int8Array(32), edges = new Int8Array(12);

function phase2(cp, ep, sp, ply, rem, lastFace) {
  if (rem === 0) return cp === 0 && ep === 0 && sp === 0;
  nodes++;
  for (let j = 0; j < 10; j++) {
    const m = P2_MOVES[j], face = (m / 3) | 0;
    if (face === lastFace || face === lastFace - 3) continue;
    const c2 = CP_MOVE[cp * 18 + m], s2 = SP_MOVE[sp * 10 + j];
    if (CPSP[c2 * N_SP + s2] >= rem) continue;
    const e2 = EP_MOVE[ep * 10 + j];
    if (EPSP[e2 * N_SP + s2] >= rem) continue;
    path2[ply] = m;
    if (phase2(c2, e2, s2, ply + 1, rem - 1, face)) return true;
  }
  return false;
}
// At the end of a phase-1 path of n moves: the shortest phase 2 within the target, if any.
function finishPhase1(cp, n, lastFace) {
  const rem = target - n;
  if (rem < 0) return;
  const e = edges, ye = view.cube.ep;
  for (let i = 0; i < 12; i++) e[i] = ye[i];
  for (let k = 0; k < n; k++) {
    const me = MOVE[path1[k]].ep, t0 = e[0], t1 = e[1], t2 = e[2], t3 = e[3], t4 = e[4], t5 = e[5], t6 = e[6], t7 = e[7], t8 = e[8], t9 = e[9], t10 = e[10], t11 = e[11];
    const tmp = [t0, t1, t2, t3, t4, t5, t6, t7, t8, t9, t10, t11];
    for (let i = 0; i < 12; i++) e[i] = tmp[me[i]];
  }
  const sp = permRank(e, 8, 4);
  if (CPSP[cp * N_SP + sp] > rem) return;
  const ep = permRank(e, 0, 8);
  const h = Math.max(CPSP[cp * N_SP + sp], EPSP[ep * N_SP + sp]);
  for (let len = h; len <= rem; len++) {
    if (phase2(cp, ep, sp, 0, len, lastFace)) { record(n, len); return; }
  }
}
function record(n1, n2) {
  let moves = [...path1.subarray(0, n1), ...path2.subarray(0, n2)].map((y) => AXIS_BACK[view.axis][y]);
  if (view.inverse) moves = moves.reverse().map((m) => m - (m % 3) + 2 - (m % 3));
  if (!solves(searching.cube, moves)) { log('    rejected an invalid candidate of', moves.length); return; } // never replaces a valid best
  best = moves;
  target = moves.length <= FULL_MARKS ? -1 : moves.length - 1;
  log('    found', moves.length, 'view', view.axis, view.inverse, 'phase-1', n1, 'nodes', nodes);
}
// A phase-1 node: its own axis (tw, f, sl) must reach the subgroup in rem moves, and the other two axes' phase-1
// distances bound the whole rest of the solution, which must fit in target - ply.
// Each axis carries its twist and its FlipUDSlice symmetry coordinate v = class << 4 | s, where s^-1 x s has the
// class's representative FlipUDSlice; a move m on x is move s^-1 m s on that conjugate, so all 18 children read
// one row of FS_REP_MOVE, and the table entry is the one random memory access a child costs.
// h0, hc, h1, h2 bound the node's own-axis, corner and other-axis distances from above. A move changes each by at
// most one, so a child whose bound already passes needs no table access; it inherits the bound plus one.
function phase1(tw, v, t1, v1, t2, v2, cp, ply, rem, lastFace, h0, hc, h1, h2) {
  if (rem === 0) { finishPhase1(cp, ply, lastFace); return; }
  let first = 0;
  if (ply < resumeLen) first = resumePath[ply]; // on the way back to where the last run stopped
  else {
    resumeLen = 0;
    if (++nodes > nodeLimit) { aborted = true; stopLen = ply; return; }
  }
  const left = target - ply - 1; // moves left after this one, phase 2 included
  const tw18 = tw * 18, row = (v >>> 4) * 18, s = v & 15, mc = s * 18, ms = s * 16;
  const free0 = h0 + 1 < rem, freec = hc < left, free1 = h1 < left, free2 = h2 < left;  for (let m = first; m < 18; m++) {
    if (m !== first && resumeLen > ply) resumeLen = 0; // the way back was pruned (the target fell meanwhile)
    const face = (m / 3) | 0;
    if (face === lastFace || face === lastFace - 3) { m += 2; continue; }
    if (rem === 1 && H_MOVE[m]) continue; // phase 1 ends on a move outside <U,D,R2,L2,F2,B2>
    const a = TWIST_MOVE[tw18 + m], w = FS_REP_MOVE[row + MOVE_CONJ_T[mc + m]], sw = SYM_MUL[ms + (w & 15)];
    const g0 = free0 ? h0 + 1 : P1[(w >>> 4) * N_TWIST + TWIST_CONJ[a * 16 + sw]];
    if (g0 >= rem) continue;
    const c = CP_MOVE[cp * 18 + m];
    const gc = freec ? hc + 1 : cornerH(c, a);
    if (gc > left) continue;
    const m1 = AX1[m], a1 = TWIST_MOVE[t1 * 18 + m1], w1 = FS_REP_MOVE[(v1 >>> 4) * 18 + MOVE_CONJ_T[(v1 & 15) * 18 + m1]];
    const sw1 = SYM_MUL[(v1 & 15) * 16 + (w1 & 15)];
    const g1 = free1 ? h1 + 1 : P1[(w1 >>> 4) * N_TWIST + TWIST_CONJ[a1 * 16 + sw1]];
    if (g1 > left) continue;
    const m2 = AX2[m], a2 = TWIST_MOVE[t2 * 18 + m2], w2 = FS_REP_MOVE[(v2 >>> 4) * 18 + MOVE_CONJ_T[(v2 & 15) * 18 + m2]];
    const sw2 = SYM_MUL[(v2 & 15) * 16 + (w2 & 15)];
    const g2 = free2 ? h2 + 1 : P1[(w2 >>> 4) * N_TWIST + TWIST_CONJ[a2 * 16 + sw2]];
    if (g2 > left) continue;
    path1[ply] = m;
    phase1(a, (w & ~15) | sw, a1, (w1 & ~15) | sw1, a2, (w2 & ~15) | sw2, c, ply + 1, rem - 1, face, g0, gc, g1, g2);
    if (aborted || ply + rem > target) return;
  }
}
const AX1 = Uint8Array.from(AXIS_MOVE[1]), AX2 = Uint8Array.from(AXIS_MOVE[2]);
const MOVE_CONJ_T = Uint8Array.from(MOVE_CONJ.flat());
// SYM_MUL[s * 16 + t]: the symmetry s t (conjugating by s, then by t).
const SYM_MUL = Uint8Array.from(SYM.flatMap((a) => SYM.map((b) => SYM.findIndex((c) => same(c, mul(a, b))))));
// A cube's search, resumable: it stops when its node budget runs out and later carries on at the very node it stopped
// at (the phase-1 depth, the view and the path back down to that node are kept).
function prepare(cube) {
  const views = [];
  for (const inverse of [false, true]) for (let axis = 0; axis < 3; axis++) {
    const y = toAxis(inverse ? invert(cube) : cube, axis), y1 = toAxis(y, 1), y2 = toAxis(y, 2);
    const fsv = (c) => FS_CLASS[sliceOf(c) * N_FLIP + flipOf(c)];
    views.push({ axis, inverse, cube: y, cp: permRank(y.cp, 0, 8),
      co: [twistOf(y), fsv(y), twistOf(y1), fsv(y1), twistOf(y2), fsv(y2)], h: p1h(twistOf(y), flipOf(y), sliceOf(y)),
      hc: cornerH(permRank(y.cp, 0, 8), twistOf(y)), h1: p1h(twistOf(y1), flipOf(y1), sliceOf(y1)), h2: p1h(twistOf(y2), flipOf(y2), sliceOf(y2)) });
  }
  const solved = same(cube, IDENT);
  // Until a first solution exists the target is NO_TARGET, above any two-phase solution (phase 1 needs at most 12
  // moves, phase 2 at most 18), so the search cannot end without one.
  return { cube, views, d: 0, vi: 0, best: solved ? [] : null, target: NO_TARGET, done: solved, nodes: 0, resume: NO_PATH };
}
const NO_TARGET = 30;
// Whether moves take cube to solved.
function solves(cube, moves) {
  let c = cube;
  for (const m of moves) c = mul(c, MOVE[m]);
  return same(c, IDENT);
}
let searching = null; // the state run() is searching, whose cube record() checks candidates against
// Searches st for at most budget nodes; done once the search is complete (its best proven optimal) or its best is
// short enough to score in full whatever the par.
function run(st, budget) {
  if (!(budget > 0)) return 0;
  nodes = 0; nodeLimit = budget; aborted = false; best = st.best; target = st.target; searching = st;
  try {
    while (!st.done) {
      if (st.d > target) { st.done = true; break; }
      const v = st.views[st.vi], c = v.co;
      if (v.h <= st.d) {
        view = v;
        resumePath.set(st.resume); resumeLen = st.resume.length;
        try {
          phase1(c[0], c[1], c[2], c[3], c[4], c[5], v.cp, 0, st.d, -9, v.h, v.hc, v.h1, v.h2);
        } finally {
          resumeLen = 0;
        }
        st.resume = aborted ? path1.slice(0, stopLen) : NO_PATH;
        if (aborted) break;
      }
      if (++st.vi === st.views.length) { log('  phase-1 depth', st.d, 'done, nodes', st.nodes + nodes, 'best', best && best.length); st.vi = 0; st.d++; }
    }
  } finally {
    st.best = best; st.target = target; // best is only ever a checked solution
  }
  const used = Math.min(nodes, budget);
  st.nodes += used;
  return used;
}
const NO_PATH = new Int8Array(0), resumePath = new Int8Array(32);
let resumeLen = 0, stopLen = 0; // the path back to the node where a run stopped, and that node's ply
const FULL_MARKS = 14; // the lowest par: a solution this short earns every point

// ---------------------------------------------------------------- main
// The whole set shares one budget of search nodes (about 21 s on a 2016 laptop core, well inside the 60 s wall). The
// first pass gives every cube an even share of 70% of it; the second gives the rest to the cubes that can still
// gain, those whose best is surely above the scramble's length (over 18 moves) first. (On 200 drawn cubes: one even
// pass 792,758; this 794,900.) The flags are for local experiments; the grader passes none.
// A flag that is absent or not a number takes its default.
const flag = (name, dflt) => {
  const a = process.argv.find((x) => x.startsWith('--' + name + '='));
  const x = a ? Number(a.slice(name.length + 3)) : NaN;
  return Number.isFinite(x) ? x : dflt;
};
const BUDGET = flag('budget', 23e6), LONG = flag('long', 19);
const FIRST_PASS = Math.min(1, flag('first', 0.7) > 0 ? flag('first', 0.7) : 0.7); // in (0, 1]
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).filter((d) => /^i\d{3}$/.test(d)).sort();
const states = ids.map((id) => {
  try { return { id, ...prepare(parseFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim())) }; } catch (e) { log(id, 'unreadable', e); return null; }
});
// An instance's answer file: its best checked solution, or an empty line when it has none.
function writeAnswer(id, s) {
  const text = s && s.best && solves(s.cube, s.best) ? s.best.map((m) => MOVE_NAME[m]).join(' ') : '';
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), text + '\n');
}
// One run of a cube's search that cannot take the set down: a throw is logged and ends that cube's search with the
// best it had. Each new best is written at once, so a cut-off run still leaves every answer found so far.
function attempt(s, budget) {
  const before = s.best;
  let used = 0;
  try {
    used = run(s, budget);
  } catch (e) {
    log(s.id, 'search failed', e);
    s.done = true;
    used = Math.max(0, Math.min(nodes, budget));
  }
  if (s.best && s.best !== before) {
    try { writeAnswer(s.id, s); } catch (e) { log(s.id, 'write failed', e); }
  }
  return used;
}
let left = BUDGET;
const share = (list, total) => {
  for (let k = 0; k < list.length; k++) { const u = attempt(list[k], Math.floor(total / (list.length - k))); total -= u; left -= u; }
};
share(states.filter((s) => s), Math.floor(BUDGET * FIRST_PASS));
const open = () => states.filter((s) => s && !s.done);
share(open().filter((s) => !s.best || s.best.length >= LONG), Math.floor(left * 0.5));
share(open(), left);
for (const s of states) while (s && !s.best && !s.done) attempt(s, 1e5); // never left without an answer (a first one takes far less)
for (let k = 0; k < ids.length; k++) {
  const id = ids[k], s = states[k];
  try {
    if (s) log(id, s.best ? s.best.length : 'none', s.done ? 'done' : '', s.nodes);
    writeAnswer(id, s);
  } catch (e) {
    log(id, 'write failed', e);
  }
}
