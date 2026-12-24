// Checks every TLA-ts model (`*.tla.ts`) and proof (`*.tla`) under a `verify/` folder.
// Usage: node scripts/verify.mjs [part of a path…]
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TIMEOUT_MS = 120_000;
const root = fileURLToPath(new URL('..', import.meta.url));
const wanted = process.argv.slice(2);
const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', '*/verify/*.tla.ts', '*/verify/*.tla'], { cwd: root, encoding: 'utf8' });
const files = listed.split('\n').filter((f) => f && (!wanted.length || wanted.some((w) => f.includes(w))));
if (!files.length) {
  console.error('verify: no models or proofs found');
  process.exit(1);
}

function tla(args, cwd) {
  return new Promise((resolve) => {
    // tla 0.0.24's compiled evaluator crashes on some sound models.
    const env = { ...process.env, TLA_TS_CODE_TREES: '1' };
    const child = spawn(join(root, 'node_modules/.bin/tla'), args, { cwd, env, timeout: TIMEOUT_MS });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => resolve({ code: null, output: String(error) }));
    child.on('close', (code) => resolve({ code, output }));
  });
}

async function check(file) {
  const scratch = mkdtempSync(join(tmpdir(), 'stackmap-verify-'));
  try {
    const proof = file.endsWith('.tla');
    if (proof) cpSync(join(root, file), join(scratch, basename(file)));
    const { code, output } = await tla(proof ? ['tlapm', '--strict', '--threads', '2', basename(file)] : [join(root, file), '-noTE', '-workers', '1'], scratch);
    // A search that stops early can still exit 0.
    const complete = output.match(proof ? /All \d+ obligations? proved/ : /[\d,]+ distinct states found, 0 states left on queue/)?.[0];
    return { ok: code === 0 && !!complete, detail: complete ?? `incomplete, exit ${code}`, output };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

let failed = 0;
const queue = [...files];
async function worker() {
  for (let file = queue.shift(); file; file = queue.shift()) {
    const { ok, detail, output } = await check(file);
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${file}: ${detail}`);
    if (ok) continue;
    failed++;
    console.log(output.trimEnd().split('\n').slice(-40).join('\n'));
  }
}
await Promise.all(Array.from({ length: Math.ceil(availableParallelism() / 2) }, worker));
console.log(failed ? `${failed} of ${files.length} failed` : `all ${files.length} hold`);
process.exitCode = failed ? 1 : 0;
