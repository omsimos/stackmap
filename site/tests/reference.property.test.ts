import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { NODE_TYPES } from '@stackmap/core';
import { formatHash, INITIAL, parseHash, SPEEDS, type ExploreState, type Known } from '@stackmap/viewer/src/explore/state';
import { run } from '../../packages/cli/src/run';
import { DEMO } from '../lib/data/paths';
import { CLI_COMMANDS, CLI_OPTIONS, SHARE_PARAMS, VIEWER_KEYS } from '../lib/reference';

const demo = JSON.parse(readFileSync(DEMO, 'utf8')) as { nodes: { id: string; type: (typeof NODE_TYPES)[number] }[]; views: { id: string }[] };
const known: Known = { nodes: new Set(demo.nodes.map((n) => n.id)), views: new Set(demo.views.map((v) => v.id)), types: new Set(demo.nodes.map((n) => n.type)) };

const node = fc.constantFrom(...known.nodes);
const state: fc.Arbitrary<ExploreState> = fc
  .record({
    selected: fc.option(node),
    view: fc.option(fc.constantFrom(...known.views)),
    hiddenTypes: fc.subarray([...known.types]).map((t) => new Set(t)),
    route: fc.option(fc.uniqueArray(node, { minLength: 2, maxLength: 2 })),
    playing: fc.boolean(),
    speed: fc.constantFrom(...SPEEDS),
  })
  .map(({ route, ...s }) => ({ ...INITIAL, ...s, mode: route ? { kind: 'route', from: route[0]!, to: route[1]! } : INITIAL.mode }));

const paramsOf = (hash: string) => [...new URLSearchParams(hash.slice(1)).keys()];

describe('the link parameters the docs list', () => {
  it('are all the ones the viewer writes', async () => {
    const listed = new Set<string>(SHARE_PARAMS.map((p) => p.param));
    await fc.assert(
      fc.property(state, (s) => {
        expect(paramsOf(formatHash(s)).filter((p) => !listed.has(p))).toEqual([]);
      }),
    );
  });

  it('each come with a link the viewer opens on the landing’s diagram and writes back unchanged', () => {
    for (const { param, example } of SHARE_PARAMS) {
      expect(paramsOf(example)).toContain(param);
      expect(decodeURIComponent(formatHash(parseHash(example, known)))).toBe(example);
    }
  });
});

describe('the keys the docs list', () => {
  const viewer = fileURLToPath(new URL('../../packages/viewer/src/', import.meta.url));
  const source = readdirSync(viewer, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => readFileSync(`${viewer}${f}`, 'utf8'))
    .join('\n');

  it('are the single keys the viewer’s source handles', () => {
    const handled = new Set([...source.matchAll(/\bkey [!=]== '([^' ])'/g)].map((m) => m[1]!.toLowerCase()));
    // = is + without Shift.
    handled.delete('=');
    const listed = VIEWER_KEYS.flatMap((k) => k.keys).filter((k) => k.length === 1 && !/[←↑→↓]/.test(k));
    expect(listed.map((k) => k.toLowerCase().replace('−', '-')).sort()).toEqual([...handled].sort());
  });
});

describe('the commands and options the docs list', () => {
  const source = readFileSync(new URL('../../packages/cli/src/run.ts', import.meta.url), 'utf8');
  const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!);
  const long = (flag: string) => flag.replace(/^-\w, /, '');

  it('are the ones stackmap --help shows, in its order and with its usage', async () => {
    const [usage, options] = (await run(['--help'], '1.2.3')).stdout.split('\nOptions:\n') as [string, string];
    expect(CLI_COMMANDS.map((c) => `${c.name} ${c.usage}`)).toEqual(all(usage, /^ {2}stackmap (\w+ +<diagram\.json>(?: \[[^\]]+\])*)/gm).map((c) => c.replace(/ +/g, ' ')));
    expect(CLI_OPTIONS.map((o) => o.flag)).toEqual(all(options, /^ {2}(-.+?) {2,}/gm));
  });

  it('are all the ones the CLI takes', () => {
    expect(CLI_COMMANDS.map((c) => c.name).sort()).toEqual([...new Set(all(source, /\bcommand !== '(\w+)'/g))].sort());
    expect(CLI_OPTIONS.map((o) => long(o.flag)).sort()).toEqual(all(source, /^ +(\w+): \{ type: '(?:boolean|string)'/gm).map((o) => `--${o}`).sort());
  });

  it('go together as listed: every other command refuses the option and names the one it is for', async () => {
    for (const { flag, for: listed } of CLI_OPTIONS) {
      const owners: string[] = listed.split(', ');
      const takesValue = new RegExp(`\\b${long(flag).slice(2)}: \\{ type: 'string'`).test(source);
      for (const { name } of CLI_COMMANDS.filter((c) => !owners.includes(c.name))) {
        const { code, stderr } = await run([name, 'no-such.json', long(flag), ...(takesValue ? ['1'] : [])], '1.2.3');
        if (listed === 'any') expect(code, `${name} ${flag}`).toBe(0);
        else expect([code, stderr.split('\n')[0]], `${name} ${flag}`).toEqual([2, expect.stringContaining(`${long(flag)} applies to ${owners.join(' and ')}`)]);
      }
    }
  });
});
