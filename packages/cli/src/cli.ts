import { failure } from './commands';
import { run } from './run';

// Injected by tsup (define), so the bundle doesn't carry the whole package.json.
declare const __STACKMAP_VERSION__: string;

const result = await run(process.argv.slice(2), __STACKMAP_VERSION__).catch(failure);
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.code;
