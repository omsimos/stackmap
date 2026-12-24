import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Inline } from '../components/docs/prose';
import { highlight, JsonCode, Terminal } from '../components/ui/Code';
import { cliSamples } from '../lib/data/cli-samples';
import { formatJson } from '../lib/data/json-format';
import { writtenIn, tags } from './built-site';

const render = (node: ReactNode) => renderToStaticMarkup(createElement('div', null, node));
const jsonish = fc.string({ unit: fc.constantFrom('"a": ', '"', '\\', ':', ' ', '-', '1', '.', 'true', 'null', '{', ',', '<', '&', 'a'), maxLength: 16 });
const line = fc.oneof(jsonish, fc.string({ unit: 'grapheme' }).map((s) => s.replace(/[\r\n]/g, ' ')));
const terminalLine = fc.oneof(
  line,
  line.map((l) => `$ ${l}`),
  fc.tuple(fc.constantFrom('error', 'warning'), fc.constantFrom(' ', '  '), fc.constantFrom('refs/unknown-node', 'schema/too_big'), fc.constantFrom('/', '/edges/6/to')).map(([tone, gap, code, at]) => `${tone}${gap}${code}${gap}${at}`),
  line.map((l) => `  fix: ${l}`),
  line.map((l) => `✗ ${l}`),
);

const linesOf = (html: string, line: RegExp) => tags(html).filter((t) => line.test(t.attrs.class ?? '')).map((t) => writtenIn(t.inner));

describe('printed code', () => {
  it('is the code itself: colouring a line changes none of its characters', async () => {
    await fc.assert(
      fc.property(line, (l) => {
        expect(writtenIn(render(highlight(l)))).toBe(l);
      }),
    );
  });

  it('numbers every line of a JSON file and prints each as it is', async () => {
    await fc.assert(
      fc.property(fc.jsonValue({ maxDepth: 4 }), (value) => {
        const code = formatJson(value);
        const html = render(createElement(JsonCode, { file: 'diagram.json', code }));
        expect(linesOf(html, /^cc$/)).toEqual(code.split('\n'));
        expect(linesOf(html, /^cn$/)).toEqual(code.split('\n').map((_, i) => `${i + 1}`));
      }),
    );
  });

  it('prints a terminal session as it was, the CLI’s own output included', async () => {
    const session = (lines: string[]) => linesOf(render(createElement(Terminal, { title: 'x', lines })), /^tl\b/);
    const { families, json } = await cliSamples();
    for (const lines of [...Object.values(families), json.split('\n')]) expect(session(lines)).toEqual(lines);
    await fc.assert(
      fc.property(fc.array(terminalLine, { maxLength: 6 }), (lines) => {
        expect(session(lines)).toEqual(lines);
      }),
    );
  });
});

describe('copy with `code` in it', () => {
  it('shows every word, and the marked ones as code', async () => {
    const words = fc.string({ unit: fc.constantFrom('a', ' ', '.', '→', '<', '"'), maxLength: 8 });
    const span = fc.string({ unit: fc.constantFrom('a', ' ', '"', ':', '&'), minLength: 1, maxLength: 8 });
    await fc.assert(
      fc.property(fc.array(fc.tuple(words, span), { maxLength: 4 }), words, (parts, end) => {
        const html = render(createElement(Inline, { text: parts.map(([w, c]) => `${w}\`${c}\``).join('') + end }));
        expect(writtenIn(html)).toBe(parts.map(([w, c]) => w + c).join('') + end);
        expect(linesOf(html, /^c$/)).toEqual(parts.map(([, c]) => c));
      }),
    );
  });
});
