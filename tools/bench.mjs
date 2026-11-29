// Local bench: draws sets with the kit's generator, runs main.ts on each (timed), scores it with the kit's scorer.
//   node tools/bench.mjs [sets=3] [first-seed=1] [--practice]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const KIT = join(homedir(), '.makefun/kits/rubiks-cube-solver-01-run-20261129-kit');
const ROOT = new URL('..', import.meta.url).pathname;
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const practice = process.argv.includes('--practice');
const sets = practice ? 1 : Number(args[0] ?? 3), first = Number(args[1] ?? 1);
const work = join(tmpdir(), 'rubiks-bench-' + process.pid);
const run = (file, env, extra = []) => execFileSync('node', [file, ...extra], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
const botArgs = (process.env.BENCH_ARGS ?? '').split(' ').filter(Boolean); // e.g. "--budget=2e7 --debug"
let total = 0;
const lens = [];
for (let k = 0; k < sets; k++) {
  rmSync(work, { recursive: true, force: true });
  let input, ref;
  if (practice) { input = join(KIT, 'practice/input'); ref = join(KIT, 'practice/reference'); }
  else {
    const seedDir = join(work, 'seed'), drawn = join(work, 'drawn');
    mkdirSync(seedDir, { recursive: true });
    const seed = createHash('sha256').update('bench' + (first + k)).digest('hex');
    writeFileSync(join(seedDir, 'seed.json'), JSON.stringify({ schema: 'agent-fun/instance-seed/v1', seed }));
    run(join(KIT, 'program/generator/draw.ts'), { MAKEFUN_INPUT_DIR: seedDir, MAKEFUN_OUTPUT_DIR: drawn });
    input = join(drawn, 'input'); ref = join(drawn, 'reference');
  }
  const out = join(work, 'out'), scores = join(work, 'scores');
  mkdirSync(out, { recursive: true }); mkdirSync(scores, { recursive: true });
  const t0 = process.hrtime.bigint();
  run(process.env.BENCH_BOT ?? join(ROOT, 'main.ts'), { MAKEFUN_INPUT_DIR: input, MAKEFUN_OUTPUT_DIR: out }, botArgs);
  const secs = Number(process.hrtime.bigint() - t0) / 1e9;
  run(join(KIT, 'program/scorer/score.ts'), { MAKEFUN_OUTPUT_DIR: out, MAKEFUN_REFERENCE_DIR: ref, MAKEFUN_SCORES_DIR: scores });
  const s = JSON.parse(readFileSync(join(scores, 'scores.json'), 'utf8'));
  const checks = JSON.parse(readFileSync(join(scores, 'checks.json'), 'utf8'));
  const detail = (Array.isArray(checks) ? checks : checks.rows ?? Object.values(checks)).map((c) => String(c.detail ?? '').replace(/solved in (\d+) moves; par is (\d+).*/, '$1/$2'));
  for (const d of detail) lens.push(d);
  total += s.score;
  console.log(`set ${practice ? 'practice' : first + k}: score ${s.score} passed ${s.passed} time ${secs.toFixed(1)}s  ${detail.join(' ')}`);
}
console.log(`mean score ${(total / sets).toFixed(0)} over ${sets} sets`);
