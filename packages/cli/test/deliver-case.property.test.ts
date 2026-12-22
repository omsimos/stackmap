import { resolve } from 'node:path';
import * as fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { deliverCommand } from '../src/commands';

const INPUT = '/work/Diagram.json';
/** One file on a disk that ignores case: `realpathSync` keeps the caller's spelling there, `.native` gives the one on disk. */
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const find = (path: string) => {
    if (resolve(path).toLowerCase() !== INPUT.toLowerCase()) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return resolve(path);
  };
  return {
    ...fs,
    realpathSync: Object.assign(find, { native: (path: string) => find(path) && INPUT }),
    readFileSync: () => '{}',
    writeFileSync: () => expect.fail('wrote a file'),
  };
});

it('refuses an output that spells its input in any case, on a disk that ignores case', async () => {
  const anyCase = fc.mixedCase(fc.constantFrom(INPUT, '/work/./diagram.json', '/work/sub/../diagram.json'));
  await fc.assert(
    fc.asyncProperty(anyCase, anyCase, async (input, out) => {
      expect(await deliverCommand(input, { template: '', out })).toEqual({
        code: 2,
        stdout: '',
        stderr: `stackmap: refusing to overwrite the input ${input}; pass -o <out.html>\n`,
      });
    }),
  );
});
