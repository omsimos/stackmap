import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { deliverCommand, validateCommand } from '../src/commands';
import { EMPTY_DATA_BLOCK } from '../src/embed';
import { CliError, writeAtomic } from '../src/io';
import { markup } from './arbitraries';

const TEMPLATE = `<!doctype html><head><title>stackmap</title></head>${EMPTY_DATA_BLOCK}`;
const valid: DiagramDraft = { kind: 'architecture', title: 'T', nodes: [{ id: 'a', type: 'service', card: { title: 'A' } }], edges: [] };
const warned: DiagramDraft = { ...valid, nodes: [{ id: 'a', type: 'service', card: { title: 'A', brand: 'postgres' } }] };
const broken: DiagramDraft = { ...valid, edges: [{ id: 'e', from: 'a', to: 'nowhere' }] };

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'stackmap-deliver-'));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Every file under `dir`; links count as files, so none is followed. */
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]))
    .sort();

describe('deliver', () => {
  /** Two spellings of a path: through folders that are there, or through links to them. */
  const INPUTS = ['d.json', './d.json', 'sub/../d.json', 'there/d.json', 'link.json', 'x.html', 'no-extension'];
  const OUTPUTS = [undefined, 'd.json', './d.json', 'sub/../d.json', 'there/d.json', 'there/sub/../d.json', 'link.json', 'hard.json', 'x.html', 'o.html', 'new/deep/o.html', 'sub', 'no-extension', 'sub/o.html'];

  it('never changes its input, writes one whole file or none, and leaves nothing else behind', async () => {
    let n = 0;
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...INPUTS), fc.constantFrom(...OUTPUTS), fc.constantFrom(valid, warned, broken, '{'), fc.boolean(), async (input, out, content, bom) => {
        const dir = join(root, `${n++}`);
        mkdirSync(join(dir, 'sub'), { recursive: true });
        const text = `${bom ? '\uFEFF' : ''}${typeof content === 'string' ? content : JSON.stringify(content)}`;
        for (const name of ['d.json', 'x.html', 'no-extension', 'hard.json']) writeFileSync(join(dir, name), text);
        symlinkSync('d.json', join(dir, 'link.json'));
        symlinkSync('.', join(dir, 'there'));
        const at = (name: string) => `${dir}/${name}`;
        const before = files(dir);
        const target = out === undefined ? at(`${input.replace(/\.json$/, '')}${input.endsWith('.html') ? '' : '.html'}`) : at(out);

        const r = await deliverCommand(at(input), { template: TEMPLATE, out: out && at(out) });

        expect(readFileSync(at(input), 'utf8')).toBe(text);
        expect(files(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
        if (r.code === 0) {
          const html = readFileSync(target);
          expect(r.stdout).toBe(`delivered ${target} · sha256 ${createHash('sha256').update(html).digest('hex')} · ${html.length} bytes\n`);
          expect(html.toString()).toContain('</script>');
          expect(r.stderr === '').toBe(content === valid);
          expect(files(dir).filter((f) => !before.includes(f)).length).toBeLessThanOrEqual(1);
        } else {
          expect(files(dir)).toEqual(before);
          expect(r.stdout).toBe('');
          expect(r.stderr).toMatch(r.code === 1 ? /✗ 1 error\n$/ : /^stackmap: (refusing to overwrite the input|cannot write) .+\n$/);
        }
        expect(r.code === 1).toBe(typeof content === 'string' || content === broken ? !/^stackmap: refusing/.test(r.stderr) : false);
      }),
      { numRuns: 300 },
    );
  });

  it('refuses, before it touches the disk, exactly the outputs that would land on its input', async () => {
    let n = 0;
    const plant = (dir: string) => {
      mkdirSync(join(dir, 'real', 'sub'), { recursive: true });
      writeFileSync(join(dir, 'real', 'd.json'), JSON.stringify(valid));
      linkSync(join(dir, 'real', 'd.json'), join(dir, 'real', 'hard.json'));
      symlinkSync('d.json', join(dir, 'real', 'link.json'));
      symlinkSync('real', join(dir, 'there'));
      symlinkSync(join('real', 'sub'), join(dir, 'deep'));
      symlinkSync('missing', join(dir, 'nowhere'));
      return dir;
    };
    const tree = (dir: string) => readdirSync(dir, { recursive: true }).sort();
    /** Where a write to `out` lands: the folders are made for real, and the system says where that leads. */
    const landing = (dir: string, out: string) => {
      try {
        mkdirSync(dirname(`${dir}/${out}`), { recursive: true });
      } catch {
        return 'nowhere';
      }
      return existsSync(`${dir}/${out}`) && realpathSync.native(`${dir}/${out}`) === realpathSync.native(join(dir, 'real', 'd.json')) ? 'input' : 'elsewhere';
    };
    const folders = fc.array(fc.constantFrom('real', 'there', 'deep', 'sub', 'new', 'nowhere', '.', '..', '..'), { maxLength: 5, size: 'max' });
    const inside = (parts: string[]) => parts.reduce((depth, p) => (depth < 0 ? depth : depth + (p === '..' ? -1 : p === '.' ? 0 : 1)), 0) >= 0;
    const output = fc.tuple(folders.filter(inside), fc.constantFrom('d.json', 'd.json', 'link.json', 'hard.json', 'o.html')).map(([parts, name]) => [...parts, name].join('/'));
    await fc.assert(
      fc.asyncProperty(fc.constantFrom('real/d.json', 'there/d.json', 'real/link.json', 'deep/../d.json'), output, async (input, out) => {
        const lands = landing(plant(join(root, `twin${n}`)), out);
        const dir = plant(join(root, `land${n++}`));
        const before = tree(dir);
        const r = await deliverCommand(`${dir}/${input}`, { template: TEMPLATE, out: `${dir}/${out}` });
        const refused = r.stderr.startsWith('stackmap: refusing to overwrite the input ');
        if (refused) expect(tree(dir)).toEqual(before);
        expect([refused, r.code]).toEqual(lands === 'input' ? [true, 2] : lands === 'elsewhere' ? [false, 0] : [refused, 2]);
        if (r.code === 0) expect(readFileSync(`${dir}/${out}`, 'utf8')).toContain('</script>');
        expect(readFileSync(join(dir, 'real', 'd.json'), 'utf8')).toBe(JSON.stringify(valid));
      }),
      { numRuns: 500, examples: [['there/d.json', 'there/new/../d.json']] },
    );
  });

  it('gives an unexpected failure as exit 2 with one line on stderr', async () => {
    const input = join(root, 'internal.json');
    writeFileSync(input, JSON.stringify(valid));
    await fc.assert(
      fc.asyncProperty(markup, async (template) => {
        const r = await deliverCommand(input, { template });
        expect(r).toMatchObject({ code: 2, stdout: '', stderr: expect.stringMatching(/^stackmap: internal error: viewer template must .+\n$/) });
      }),
    );
  });
});

describe('validate', () => {
  it('says the same with and without a byte order mark', async () => {
    const [plain, marked] = [join(root, 'plain.json'), join(root, 'marked.json')];
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.json(), fc.constantFrom(valid, warned, broken).map((d) => JSON.stringify(d)), fc.string()), fc.boolean(), async (text, json) => {
        fc.pre(!text.startsWith('\uFEFF'));
        writeFileSync(plain, text);
        writeFileSync(marked, `\uFEFF${text}`);
        expect(await validateCommand(marked, { json })).toEqual(await validateCommand(plain, { json }));
      }),
    );
  });
});

describe('writeAtomic', () => {
  it('creates the folders a path names, replaces what is there, and leaves no other file', async () => {
    let n = 0;
    const name = fc.string({ unit: fc.constantFrom(...'ab .-_é注'), minLength: 1, maxLength: 8 }).filter((s) => !/^\.*$/.test(s));
    await fc.assert(
      fc.property(fc.array(name, { minLength: 1, maxLength: 5 }), fc.array(fc.string(), { minLength: 1, maxLength: 3 }), (parts, writes) => {
        const dir = join(root, `w${n++}`);
        const path = join(dir, ...parts);
        for (const data of writes) writeAtomic(path, data);
        expect(readFileSync(path)).toEqual(Buffer.from(writes.at(-1)!));
        expect(readdirSync(dirname(path))).toEqual([basename(path)]);
        expect(files(dir)).toEqual([path]);
      }),
    );
  });

  it('follows a link before a `..`, as the system does', () => {
    const dir = join(root, 'linked');
    mkdirSync(join(dir, 'real', 'sub'), { recursive: true });
    symlinkSync(join('real', 'sub'), join(dir, 'deep'));
    writeAtomic(`${dir}/deep/../sub/o.html`, 'x');
    expect(files(dir)).toEqual([join(dir, 'deep'), join(dir, 'real', 'sub', 'o.html')]);
  });

  it('writes a name of any length the disk takes', async () => {
    const dir = join(root, 'long');
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 255 }), (length) => {
        const path = join(dir, 'x'.repeat(length));
        writeAtomic(path, `${length}`);
        expect(readFileSync(path, 'utf8')).toBe(`${length}`);
      }),
      { examples: [[255]] },
    );
  });

  it('says it cannot write, and leaves every file as it was, whatever stands in the way', async () => {
    let n = 0;
    const folders = fc.array(fc.constantFrom('new', 'deep'), { maxLength: 2 });
    await fc.assert(
      fc.property(fc.constantFrom('taken/o.html', 'file/o.html', 'nowhere/o.html', 'x'.repeat(256)), folders, (blocked, below) => {
        const dir = join(root, `blocked${n++}`);
        mkdirSync(join(dir, 'taken', 'o.html'), { recursive: true });
        writeFileSync(join(dir, 'file'), 'kept');
        symlinkSync('missing', join(dir, 'nowhere'));
        const path = blocked === 'taken/o.html' ? join(dir, blocked) : join(dir, dirname(blocked), ...below, basename(blocked));
        const before = files(dir);
        const write = () => writeAtomic(path, 'x');
        expect(write).toThrow(CliError);
        expect(write).toThrow(`cannot write ${path}: `);
        expect(files(dir)).toEqual(before);
        expect(existsSync(join(dir, 'taken', 'o.html'))).toBe(true);
        expect(readFileSync(join(dir, 'file'), 'utf8')).toBe('kept');
      }),
    );
  });
});
