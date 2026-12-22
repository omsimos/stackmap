import type { LaidOutDiagram } from '@stackmap/core';
import type { Entry } from '../lib/catalog';
import { cliSamples } from '../lib/data/cli-samples';
import { diagnosticCodes } from '../lib/data/codes';
import { layoutSite, readSources } from '../lib/data/diagrams';
import { repairRound } from '../lib/data/receipt';
import { staticDiagram } from '../lib/data/static-html';
import { installCommands, readCliVersion } from '../lib/data/version';

// What `bun run data` writes to generated/, made in memory: a clean checkout has no generated/ when the tests run.
// The receipt is the one stand-in, since the real one needs a viewer build.

export async function siteData() {
  const version = readCliVersion();
  const receipt = { file: '.stackmap/commerce-api/diagram.html', sha256: '0'.repeat(64), bytes: 1 };
  return { SITE: { version, install: installCommands(version), receipt, repair: await repairRound(), cli: await cliSamples(), codes: diagnosticCodes() } };
}

export async function diagramData() {
  const built = await layoutSite();
  const groups: Record<string, Record<string, LaidOutDiagram>> = { gallery: built.gallery, examples: built.examples, skill: built.skill, checkout: built.checkout };
  const stillOf = (key: string) => {
    if (key === 'demo') return staticDiagram(built.demo);
    if (key === 'quickStart') return staticDiagram(built.quickStart);
    const [group, ...name] = key.split('/');
    return staticDiagram(groups[group!]![name.join('/')]!);
  };
  return {
    SOURCES: readSources(),
    DEMO: built.demo,
    QUICK_START: built.quickStart,
    CHECKOUT: built.checkout,
    diagramOf: (e: Pick<Entry, 'source' | 'key'>) => built[e.source][e.key]!,
    stillOf,
  };
}

export interface Tag {
  name: string;
  attrs: Record<string, string>;
  /** inside an aria-hidden element, or one itself */
  hidden: boolean;
  /** the markup between its opening and closing tags */
  inner: string;
  parent?: Tag;
}

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The elements of React's static markup, which closes every tag, quotes attributes and escapes what is in them. */
export function tags(html: string): Tag[] {
  const found: Tag[] = [];
  const open: { tag: Tag; from: number }[] = [];
  for (const m of html.matchAll(/<(\/?)([a-z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>/gi)) {
    if (m[1]) {
      const { tag, from } = open.pop()!;
      if (tag.name !== m[2]!.toLowerCase()) throw new Error(`</${m[2]}> closes <${tag.name}>`);
      tag.inner = html.slice(from, m.index);
      continue;
    }
    const attrs = Object.fromEntries([...m[3]!.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map((a) => [a[1]!, unescape(a[2] ?? '')]));
    const tag: Tag = { name: m[2]!.toLowerCase(), attrs, hidden: attrs['aria-hidden'] === 'true' || !!open.at(-1)?.tag.hidden, inner: '', parent: open.at(-1)?.tag };
    found.push(tag);
    if (!m[4]) open.push({ tag, from: m.index + m[0].length });
  }
  return found;
}

const undrawn = (html: string) => html.replace(/<(script|style|svg)\b.*?<\/\1>/gs, '');

/** The text as written, every space kept. */
export const writtenIn = (html: string) => unescape(undrawn(html).replace(/<[^>]*>/g, ''));

export const textOf = (html: string) => writtenIn(html).replace(/\s+/g, ' ').trim();

/** The pieces of text, one for each element that holds any. */
export const textRuns = (html: string) =>
  undrawn(html)
    .split(/<[^>]*>/)
    .flatMap((run) => unescape(run).trim() || []);

export interface Rule {
  selectors: string[];
  /** the at-rules around it, outermost first */
  within: string[];
  declarations: Record<string, string>;
}

/** The style rules of a stylesheet that nests nothing but at-rules, as the site's do. */
export function rules(css: string): Rule[] {
  const found: Rule[] = [];
  const within: string[] = [];
  const pieces = css.replace(/\/\*.*?\*\//gs, '').matchAll(/([^{}]*)([{}])/g);
  let head = '';
  for (const [, text, brace] of pieces) {
    if (brace === '{') {
      if (head) within.push(head);
      head = text!.trim();
    } else if (head) {
      const declarations = Object.fromEntries(text!.split(/;(?![^(]*\))/).flatMap((d) => (d.includes(':') ? [[d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]] : [])));
      found.push({ selectors: head.split(/,(?![^(]*\))/).map((x) => x.trim()), within: [...within], declarations });
      head = '';
    } else within.pop();
  }
  return found;
}

/** Whether a selector of tags, classes and attributes, joined by spaces, picks out the element. */
export function matches(selector: string, tag: Tag | undefined): boolean {
  const steps = selector.split(' ');
  const last = steps.pop()!;
  const own = [...last.matchAll(/^([a-z][\w-]*)|\.([\w-]+)|\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/g)];
  if (!tag || !own.every(([, name, cls, attr, value]) => (name ? tag.name === name : cls ? ` ${tag.attrs.class ?? ''} `.includes(` ${cls} `) : attr! in tag.attrs && (value === undefined || tag.attrs[attr!] === value)))) return false;
  if (!steps.length) return true;
  for (let up = tag.parent; up; up = up.parent) if (matches(steps.join(' '), up)) return true;
  return false;
}
