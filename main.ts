// Rubik's Cube solver — entry for rubiks-cube-solver-01-run-20261206 (make.fun).
//
// Herbert Kociemba's two-phase algorithm, implemented here from the
// algorithm's own coordinates. A cube is kept as cubies (corner/edge
// permutation + orientation). Phase 1 searches (iterative deepening, with
// pruning tables) for a short prefix that lands in the subgroup
// <U, D, R2, F2, L2, B2>; phase 2 finishes inside that subgroup. The search
// is run on several views of the same cube — the cube, its inverse, and two
// whole-cube rotations with their inverses — because the subgroup treats the
// U/D axis specially, so a scramble that is awkward on one axis is often
// easy on another. The shortest solution over all views is the answer.
//
// The work is budgeted by counting search nodes, never by the clock, so two
// runs write byte-identical files. Budgets are deliberately small: the
// whole set must finish far inside the 60 s wall even on a slower grader
// and on a harder-than-practice set.
//
// Node 22, standard library only. Reads MAKEFUN_INPUT_DIR (default /input),
// writes MAKEFUN_OUTPUT_DIR (default /output), one solution.txt per cube:
// moves separated by spaces, half-turn metric, at most 1,024 bytes.
//
// SPDX-License-Identifier: MIT

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ budgets
//
// Tuned on the practice set plus fresh generator sets (see BUILD-REPORT.md).
// PHASE_A finds a first solution for every cube; PHASE_B then hunts for a
// shorter one in each view. VIEW_NODES caps one view's phase-2 search.
const PHASE_A_NODES = 3_000_000;
const PHASE_A_EXTRA_NODES = 9_000_000;
const PHASE_A_EXTRA_LEN = 24;
const VIEW_NODES = 2_500_000;
const MAX_LEN = 22;

// ------------------------------------------------------------------ the cube

const FACE_LETTERS = 'URFDLB';
const moveText = (m: number): string => FACE_LETTERS[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A quarter turn of one face, as cubie moves. Faces in U, R, F, D, L, B
// order. cp/ep say where each cubie goes, co/eo how its orientation changes.
// (These six rows are the cube's geometry; any correct solver has them.)
const QUARTER: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

type State = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedState(): State {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneState(s: State): State {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}

// Apply one quarter turn of face `face` to the corners / edges in place.
function turnCorners(s: State, face: number): void {
  const q = QUARTER[face];
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  for (let i = 0; i < 8; i++) {
    cp[i] = s.cp[q.cp[i]];
    co[i] = (s.co[q.cp[i]] + q.co[i]) % 3;
  }
  s.cp = cp;
  s.co = co;
}

function turnEdges(s: State, face: number): void {
  const q = QUARTER[face];
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 12; i++) {
    ep[i] = s.ep[q.ep[i]];
    eo[i] = (s.eo[q.ep[i]] + q.eo[i]) % 2;
  }
  s.ep = ep;
  s.eo = eo;
}

// Move m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
function doMove(s: State, m: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    turnCorners(s, face);
    turnEdges(s, face);
  }
}

function doMoves(s: State, moves: number[]): void {
  for (const m of moves) doMove(s, m);
}

function isSolved(s: State): boolean {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// The cube that undoes this state.
function inverseState(s: State): State {
  const out = solvedState();
  for (let i = 0; i < 8; i++) {
    out.cp[s.cp[i]] = i;
    out.co[s.cp[i]] = (3 - s.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    out.ep[s.ep[i]] = i;
    out.eo[s.ep[i]] = s.eo[i];
  }
  return out;
}

// ------------------------------------------------------------------ facelets

// Kociemba's facelet string: faces U, R, F, D, L, B, nine facelets each,
// read row by row as the face is seen from outside.
const faceletIndex = (face: string, n: number): number => 9 * FACE_LETTERS.indexOf(face) + n - 1;
const CORNER_SLOTS: number[][] = [
  [faceletIndex('U', 9), faceletIndex('R', 1), faceletIndex('F', 3)],
  [faceletIndex('U', 7), faceletIndex('F', 1), faceletIndex('L', 3)],
  [faceletIndex('U', 1), faceletIndex('L', 1), faceletIndex('B', 3)],
  [faceletIndex('U', 3), faceletIndex('B', 1), faceletIndex('R', 3)],
  [faceletIndex('D', 3), faceletIndex('F', 9), faceletIndex('R', 7)],
  [faceletIndex('D', 1), faceletIndex('L', 9), faceletIndex('F', 7)],
  [faceletIndex('D', 7), faceletIndex('B', 9), faceletIndex('L', 7)],
  [faceletIndex('D', 9), faceletIndex('R', 9), faceletIndex('B', 7)],
];
const EDGE_SLOTS: number[][] = [
  [faceletIndex('U', 6), faceletIndex('R', 2)],
  [faceletIndex('U', 8), faceletIndex('F', 2)],
  [faceletIndex('U', 4), faceletIndex('L', 2)],
  [faceletIndex('U', 2), faceletIndex('B', 2)],
  [faceletIndex('D', 6), faceletIndex('R', 8)],
  [faceletIndex('D', 2), faceletIndex('F', 8)],
  [faceletIndex('D', 4), faceletIndex('L', 8)],
  [faceletIndex('D', 8), faceletIndex('B', 8)],
  [faceletIndex('F', 6), faceletIndex('R', 4)],
  [faceletIndex('F', 4), faceletIndex('L', 6)],
  [faceletIndex('B', 6), faceletIndex('L', 4)],
  [faceletIndex('B', 4), faceletIndex('R', 6)],
];
const CORNER_COLOURS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOURS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function stateToFacelets(s: State): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACE_LETTERS[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++) out[CORNER_SLOTS[i][(n + s.co[i]) % 3]] = CORNER_COLOURS[s.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++) out[EDGE_SLOTS[i][(n + s.eo[i]) % 2]] = EDGE_COLOURS[s.ep[i]][n];
  return out.join('');
}

function faceletsToState(s: string): State | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACE_LETTERS[i]) return null;
  const c = solvedState();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_SLOTS[i][ori]] !== 'U' && s[CORNER_SLOTS[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_SLOTS[i][(ori + 1) % 3]];
    const col2 = s[CORNER_SLOTS[i][(ori + 2) % 3]];
    const j = CORNER_COLOURS.findIndex(
      (cc) => cc[0] === s[CORNER_SLOTS[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_SLOTS[i][0]];
    const b = s[EDGE_SLOTS[i][1]];
    let j = EDGE_COLOURS.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOURS.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (stateToFacelets(c) !== s) return null;
  return c;
}

// ------------------------------------------------------------------ coordinates

const binom = (n: number, k: number): number => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
};

const fact = (n: number): number => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};

function rotLeft(a: number[], l: number, r: number): void {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}

function rotRight(a: number[], l: number, r: number): void {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

type Coord = { read(s: State): number; write(s: State, index: number): void };

/**
 * Coordinate for the cubies numbered lo..hi: where they sit (a combination
 * over the whole row) times the factorial of their count, plus their
 * permutation. `tail` counts the combination from the far end of the row
 * (the slice edges' case).
 */
function permCoord(corners: boolean, lo: number, hi: number, tail = false): Coord {
  const count = hi - lo; // last index among "ours"
  const permSize = fact(count + 1);
  const last = corners ? 7 : 11;
  const field = corners ? 'cp' : 'ep';
  const ours = new Array<number>(count + 1).fill(0);
  return {
    write(s: State, index: number): void {
      for (let i = 0; i <= count; i++) ours[i] = i + lo;
      let b = index % permSize;
      let a = (index / permSize) | 0;
      const perm = s[field];
      for (let i = 0; i <= last; i++) perm[i] = -1;
      for (let j = 1; j <= count; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) {
          rotRight(ours, 0, j);
          k--;
        }
      }
      let x = count;
      if (tail) {
        for (let j = 0; j <= last; j++) {
          const c = binom(last - j, x + 1);
          if (a - c >= 0) {
            perm[j] = ours[count - x];
            a -= c;
            x--;
          }
        }
      } else {
        for (let j = last; j >= 0; j--) {
          const c = binom(j, x + 1);
          if (a - c >= 0) {
            perm[j] = ours[x];
            a -= c;
            x--;
          }
        }
      }
    },
    read(s: State): number {
      const perm = s[field];
      for (let i = 0; i <= count; i++) ours[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (tail) {
        for (let j = last; j >= 0; j--) {
          if (lo <= perm[j] && perm[j] <= hi) {
            a += binom(last - j, x + 1);
            ours[count - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= last; j++) {
          if (lo <= perm[j] && perm[j] <= hi) {
            a += binom(j, x + 1);
            ours[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = count; j >= 0; j--) {
        let k = 0;
        while (ours[j] !== lo + j) {
          rotLeft(ours, 0, j);
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * permSize + b;
    },
  };
}

const COORDS: Record<string, Coord> = {
  twist: {
    write(s: State, v: number): void {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = v % 3;
        v = (v / 3) | 0;
        s.co[i] = ori;
        parity += ori;
      }
      s.co[7] = (3 - (parity % 3)) % 3;
    },
    read(s: State): number {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + s.co[i];
      return v;
    },
  },
  flip: {
    write(s: State, v: number): void {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = v % 2;
        v = (v / 2) | 0;
        s.eo[i] = ori;
        parity += ori;
      }
      s.eo[11] = (2 - (parity % 2)) % 2;
    },
    read(s: State): number {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + s.eo[i];
      return v;
    },
  },
  URFtoDLF: permCoord(true, 0, 5),
  URtoUL: permCoord(false, 0, 2),
  UBtoDF: permCoord(false, 3, 5),
  URtoDF: permCoord(false, 0, 5),
  FRtoBR: permCoord(false, 8, 11, true),
};

function cornerParity(s: State): number {
  let n = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (s.cp[j] > s.cp[i]) n++;
  return n % 2;
}

// ------------------------------------------------------------------ tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE = 495; // which 4 of 12 edges sit in the middle layer
const N_SLICE_PERM = 24; // their order inside it
const N_URFTODLF = 20160;
const N_URTODF = 20160;
const N_URTOUL = 1320;
const N_UBTODF = 1320;
const N_PARITY = 2;

// Corner parity flips on U/D quarter turns and on R/L/F/B half turns;
// parity of the corner permutation after a move, indexed by [parity][move].
const PARITY_AFTER: number[][] = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Phase 2 may only use U, U2, U', R2, F2, D, D2, D', L2, B2.
const PHASE2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IS_PHASE2 = new Uint8Array(18);
for (const m of PHASE2_MOVES) IS_PHASE2[m] = 1;

// Moves that may follow a move of face `last`: never the same face twice
// running, and opposite faces only in the order U D, R L, F B (so U then D
// is allowed, D then U is not — the same sequences are still reachable).
function allowedAfter(last: number, moves: number[]): Int8Array {
  const out: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return Int8Array.from(out);
}
const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
const NEXT1: Int8Array[] = Array.from({ length: 7 }, (_, last) => allowedAfter(last, ALL_MOVES));
const NEXT2: Int8Array[] = Array.from({ length: 7 }, (_, last) => allowedAfter(last, PHASE2_MOVES));

type Tables = {
  twist: Int32Array;
  flip: Int32Array;
  frtobr: Int32Array;
  urftodlf: Int32Array;
  urtodf: Int32Array;
  urtoul: Int32Array;
  ubtodf: Int32Array;
  merge: Int32Array;
  sliceTwist: Uint8Array;
  sliceFlip: Uint8Array;
  sliceUrfParity: Uint8Array;
  sliceUrParity: Uint8Array;
};

let TABLES: Tables | null = null;

// Move table for one coordinate: for every coordinate value and every one
// of the 18 moves, the coordinate after that move.
function buildMoveTable(corners: boolean, name: string, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const s = solvedState();
  for (let i = 0; i < size; i++) {
    COORDS[name].write(s, i);
    for (let face = 0; face < 6; face++) {
      for (let power = 0; power < 3; power++) {
        if (corners) turnCorners(s, face);
        else turnEdges(s, face);
        table[i * 18 + face * 3 + power] = COORDS[name].read(s);
      }
      if (corners) turnCorners(s, face);
      else turnEdges(s, face);
    }
  }
  return table;
}

// Pruning table by breadth-first search from the solved coordinate: the
// smallest number of moves (from `moves`) that reaches each value.
function buildPruning(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) {
          table[j] = depth + 1;
          done++;
        }
      }
    }
  }
  return table;
}

function buildTables(): Tables {
  if (TABLES !== null) return TABLES;
  const twist = buildMoveTable(true, 'twist', N_TWIST);
  const flip = buildMoveTable(false, 'flip', N_FLIP);
  const frtobr = buildMoveTable(false, 'FRtoBR', N_FRTOBR);
  const urftodlf = buildMoveTable(true, 'URFtoDLF', N_URFTODLF);
  const urtodf = buildMoveTable(false, 'URtoDF', N_URTODF);
  const urtoul = buildMoveTable(false, 'URtoUL', N_URTOUL);
  const ubtodf = buildMoveTable(false, 'UBtoDF', N_UBTODF);

  // Merge the two 3-edge coordinates (UR..UL and UB..DF) into URtoDF.
  const merge = new Int32Array(336 * 336);
  const a = solvedState();
  const b = solvedState();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORDS.URtoUL.write(a, x);
      COORDS.UBtoDF.write(b, y);
      let clash = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            clash = true;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      merge[x * 336 + y] = clash ? -1 : COORDS.URtoDF.read(b);
    }
  }

  // Phase-1 pruning: (twist, slice) and (flip, slice). A move table row for
  // the FRtoBR coordinate with its within-slice permutation set to 0 gives
  // the next slice as the row's value / 24.
  const sliceTwist = buildPruning(N_SLICE * N_TWIST, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE;
    const tw = (i / N_SLICE) | 0;
    return twist[tw * 18 + m] * N_SLICE + ((frtobr[slice * N_SLICE_PERM * 18 + m] / N_SLICE_PERM) | 0);
  });
  const sliceFlip = buildPruning(N_SLICE * N_FLIP, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE;
    const fl = (i / N_SLICE) | 0;
    return flip[fl * 18 + m] * N_SLICE + ((frtobr[slice * N_SLICE_PERM * 18 + m] / N_SLICE_PERM) | 0);
  });
  // Phase-2 pruning: (URFtoDLF, slice-perm, parity) and (URtoDF,
  // slice-perm, parity). Inside phase 2 the slice edges never leave the
  // middle layer, so the FRtoBR coordinate is just its permutation part.
  const sliceUrfParity = buildPruning(N_SLICE_PERM * N_URFTODLF * N_PARITY, PHASE2_MOVES, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE_PERM;
    const c = (i / 2 / N_SLICE_PERM) | 0;
    return (urftodlf[c * 18 + m] * N_SLICE_PERM + frtobr[slice * 18 + m]) * 2 + PARITY_AFTER[parity][m];
  });
  const sliceUrParity = buildPruning(N_SLICE_PERM * N_URTODF * N_PARITY, PHASE2_MOVES, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE_PERM;
    const c = (i / 2 / N_SLICE_PERM) | 0;
    return (urtodf[c * 18 + m] * N_SLICE_PERM + frtobr[slice * 18 + m]) * 2 + PARITY_AFTER[parity][m];
  });

  TABLES = { twist, flip, frtobr, urftodlf, urtodf, urtoul, ubtodf, merge, sliceTwist, sliceFlip, sliceUrfParity, sliceUrParity };
  return TABLES;
}

// ------------------------------------------------------------------ the search

/**
 * Two-phase search of one cube state.
 *
 * Phase 1 (iterative deepening, depth d1 = 0, 1, 2, ...) finds a prefix
 * that zeroes twist, flip and the slice coordinate. Phase 2 then finishes
 * inside the subgroup with only PHASE2_MOVES. With `firstOnly` the search
 * stops at the first complete solution (up to `maxLen` moves); otherwise it
 * keeps looking for shorter ones until `nodeBudget` nodes are spent.
 * Returns the shortest moves found, or null. Deterministic: the budget
 * counts search nodes, never the clock.
 */
function twoPhase(s: State, maxLen: number, nodeBudget: number, firstOnly: boolean): number[] | null {
  const t = buildTables();
  const flip0 = COORDS.flip.read(s);
  const twist0 = COORDS.twist.read(s);
  const frtobr0 = COORDS.FRtoBR.read(s);
  const slice0 = (frtobr0 / N_SLICE_PERM) | 0;
  const parity0 = cornerParity(s);
  const urftodlf0 = COORDS.URFtoDLF.read(s);
  const urtoul0 = COORDS.URtoUL.read(s);
  const ubtodf0 = COORDS.UBtoDF.read(s);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLen + 1;
  let spent = 0;
  let stop = false;

  // Lower bound on phase-1 moves still needed.
  const phase1Bound = (fl: number, tw: number, sl: number): number =>
    Math.max(t.sliceFlip[N_SLICE * fl + sl], t.sliceTwist[N_SLICE * tw + sl]);
  // Lower bound on phase-2 moves still needed. `fr` is the FRtoBR
  // coordinate, which inside phase 2 is just its permutation part.
  const phase2Bound = (ud: number, ul: number, fr: number, pa: number): number =>
    Math.max(
      t.sliceUrParity[(N_SLICE_PERM * ud + fr) * 2 + pa],
      t.sliceUrfParity[(N_SLICE_PERM * ul + fr) * 2 + pa],
    );

  function phase2(depth: number, togo: number, ud: number, ul: number, fr: number, pa: number, last: number): boolean {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    if (togo === 0) return phase2Bound(ud, ul, fr, pa) === 0;
    if (phase2Bound(ud, ul, fr, pa) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          t.urtodf[ud * 18 + m],
          t.urftodlf[ul * 18 + m],
          t.frtobr[fr * 18 + m],
          PARITY_AFTER[pa][m],
          (m / 3) | 0,
        )
      )
        return true;
      if (stop) return false;
    }
    return false;
  }

  // Starting from a state reached after d1 phase-1 moves (path[0..d1)),
  // try phase 2 at every length that could still beat the best so far.
  function tryPhase2(d1: number): void {
    let ul = urftodlf0;
    let fr = frtobr0;
    let pa = parity0;
    let uul = urtoul0;
    let ubd = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      ul = t.urftodlf[ul * 18 + m];
      fr = t.frtobr[fr * 18 + m];
      pa = PARITY_AFTER[pa][m];
      uul = t.urtoul[uul * 18 + m];
      ubd = t.ubtodf[ubd * 18 + m];
    }
    const ud = t.merge[uul * 336 + ubd];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    for (let d2 = phase2Bound(ud, ul, fr, pa); d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, ud, ul, fr, pa, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (firstOnly) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, fl: number, tw: number, sl: number, last: number): void {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      // In the subgroup. Skip when the last phase-1 move is itself a
      // phase-2 move: that prefix was already tried one move earlier.
      if (phase1Bound(fl, tw, sl) === 0 && (depth === 0 || !IS_PHASE2[path[depth - 1]])) tryPhase2(depth);
      return;
    }
    if (phase1Bound(fl, tw, sl) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        t.flip[fl * 18 + m],
        t.twist[tw * 18 + m],
        (t.frtobr[sl * N_SLICE_PERM * 18 + m] / N_SLICE_PERM) | 0,
        (m / 3) | 0,
      );
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return best;
}

// ------------------------------------------------------------------ six views

/** Reverse a move list and undo each move: the solution of the inverse cube. */
function invertMoveList(moves: number[]): number[] {
  return moves
    .slice()
    .reverse()
    .map((m) => (m % 3 === 1 ? m : m % 3 === 0 ? m + 2 : m - 2));
}

type Vec3 = [number, number, number];

// Where a facelet sits in 3D: position and outward normal. Faces are read
// row by row from outside, so e.g. U's rows run toward F.
function faceletGeometry(face: string, row: number, col: number): { pos: Vec3; normal: Vec3 } {
  switch (face) {
    case 'U':
      return { pos: [col - 1, 1, row - 1], normal: [0, 1, 0] };
    case 'D':
      return { pos: [col - 1, -1, 1 - row], normal: [0, -1, 0] };
    case 'F':
      return { pos: [col - 1, 1 - row, 1], normal: [0, 0, 1] };
    case 'B':
      return { pos: [1 - col, 1 - row, -1], normal: [0, 0, -1] };
    case 'R':
      return { pos: [1, 1 - row, 1 - col], normal: [1, 0, 0] };
    default: // L
      return { pos: [-1, 1 - row, col - 1], normal: [-1, 0, 0] };
  }
}

const GEOM: { pos: Vec3; normal: Vec3 }[] = [];
for (let fi = 0; fi < 6; fi++)
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) GEOM.push(faceletGeometry(FACE_LETTERS[fi], r, c));

const vecKey = (v: Vec3): string => v.join(',');
const GEOM_LOOKUP = new Map(GEOM.map((g, i) => [vecKey(g.pos) + '|' + vecKey(g.normal), i]));

type WholeCubeRotation = { perm: number[]; relabel: Record<string, string> };

// A whole-cube rotation: where each facelet moves, and how colours are
// renamed so the rotated cube's centres match their faces again.
function makeRotation(rotate: (v: Vec3) => Vec3, relabel: Record<string, string>): WholeCubeRotation {
  const perm = new Array<number>(54);
  for (let i = 0; i < 54; i++) {
    perm[i] = GEOM_LOOKUP.get(vecKey(rotate(GEOM[i].pos)) + '|' + vecKey(rotate(GEOM[i].normal))) as number;
  }
  return { perm, relabel };
}

// Roll the cube so the B face comes up (turn about the R-L axis), and so
// the L face comes up (turn about the F-B axis). With the identity these
// give the three choices of up axis.
const ROT_ROLL = makeRotation(
  ([x, y, z]) => [x, -z, y],
  { U: 'F', F: 'D', D: 'B', B: 'U', R: 'R', L: 'L' },
);
const ROT_TURN = makeRotation(
  ([x, y, z]) => [y, -x, z],
  { U: 'R', R: 'D', D: 'L', L: 'U', F: 'F', B: 'B' },
);

function rotateFacelets(facelets: string, rot: WholeCubeRotation): string {
  const moved = new Array<string>(54);
  for (let i = 0; i < 54; i++) moved[rot.perm[i]] = facelets[i];
  return moved.map((ch) => rot.relabel[ch]).join('');
}

/** One view: a state to solve, and how to map its solution back to moves
 *  of the original cube. */
type View = { state: State; mapBack: (moves: number[]) => number[] };

function viewsOf(facelets: string, s: State): View[] {
  const identity = (moves: number[]): number[] => moves;
  const out: View[] = [
    { state: s, mapBack: identity },
    { state: inverseState(s), mapBack: invertMoveList },
  ];
  for (const rot of [ROT_ROLL, ROT_TURN]) {
    const turned = faceletsToState(rotateFacelets(facelets, rot));
    if (turned === null) continue;
    const undoRelabel: Record<string, string> = {};
    for (const [from, to] of Object.entries(rot.relabel)) undoRelabel[to] = from;
    const remapFaces = (moves: number[]): number[] =>
      moves.map((m) => FACE_LETTERS.indexOf(undoRelabel[FACE_LETTERS[(m / 3) | 0]]) * 3 + (m % 3));
    out.push({ state: turned, mapBack: remapFaces });
    out.push({ state: inverseState(turned), mapBack: (moves: number[]) => remapFaces(invertMoveList(moves)) });
  }
  return out;
}

// ------------------------------------------------------------------ driver

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT_DIR).sort()) {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const state = faceletsToState(facelets);
  if (state === null) throw new Error(`${id}/cube.txt names no cube`);

  // Phase A: a first solution, so every cube is answered whatever follows.
  let best: number[] | null = twoPhase(state, MAX_LEN, PHASE_A_NODES, true);
  if (best === null) best = twoPhase(state, PHASE_A_EXTRA_LEN, PHASE_A_EXTRA_NODES, true);
  if (best === null) throw new Error(`${id}: no solution found`);

  // Phase B: every view, searched only for a shorter solution.
  for (const view of viewsOf(facelets, state)) {
    if (best.length <= 1) break;
    const shorter = twoPhase(view.state, best.length - 1, VIEW_NODES, false);
    if (shorter !== null && shorter.length < best.length) {
      const mapped = view.mapBack(shorter);
      if (mapped.length < best.length) best = mapped;
    }
  }

  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), best.map(moveText).join(' ') + '\n');
}
