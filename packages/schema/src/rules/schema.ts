import { DIAGRAM_KINDS, type DiagramKind } from '@stackmap/core';
import * as z from 'zod';
import type { Diagnostic } from '../diagnostics';
import { DiagramDraftSchema, HTTP_URL, ID_PATTERN, LIMITS, REPO_PATH, VISIBLE_TEXT } from '../schema';
import { closest, pointer, toId, unusedId } from '../util';
import { nodeTypes } from './kinds';

type Path = readonly PropertyKey[];
type Fields = Record<string, z.ZodType>;

const kindOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const isObject = (v: unknown): v is Record<PropertyKey, unknown> => kindOf(v) === 'object';

function valueAt(input: unknown, path: Path): unknown {
  let v = input;
  for (const k of path) v = v !== null && typeof v === 'object' ? (v as Record<PropertyKey, unknown>)[k] : undefined;
  return v;
}

/** The schema of a field once it is there. */
const present = (field: unknown) => (field instanceof z.ZodOptional ? field.unwrap() : field);

/** The fields the object at `path` takes; none where there is no object. */
function fieldsAt(path: Path): Fields {
  let schema: unknown = DiagramDraftSchema;
  for (const key of path) schema = present(schema instanceof z.ZodArray ? schema.element : schema instanceof z.ZodObject ? (schema.shape as Fields)[String(key)] : undefined);
  return schema instanceof z.ZodObject ? (schema.shape as Fields) : {};
}

/**
 * The plain-object child of `path` that accepts `key` (a node's `brand` belongs in `card`). Arrays are
 * skipped: "move label into rows" would send the agent off to invent a row.
 */
const childAccepting = (path: Path, key: string) => Object.keys(fieldsAt(path)).find((k) => Object.hasOwn(fieldsAt([...path, k]), key));

/** The object around the one at `path`: a node's is the diagram, past the array it sits in. */
const enclosing = (path: Path) => (typeof path.at(-1) === 'number' ? path.slice(0, -2) : path.slice(0, -1));

// Names authors reach for that mean an existing field.
const ALIASES: Record<string, string> = { name: 'title', label: 'title', description: 'subtitle', desc: 'subtitle', icon: 'brand', logo: 'brand' };

/** Where `key`, which the object at `path` doesn't take, was meant to go: the object, and its name there. */
function meantFor(path: Path, key: string): { home: Path; as: string } | undefined {
  // Own keys only: an agent's stray `constructor` or `toString` is on every object's prototype.
  const alias = Object.hasOwn(ALIASES, key) ? ALIASES[key]! : undefined;
  if (alias && Object.hasOwn(fieldsAt(path), alias)) return { home: path, as: alias };
  // A node's `label` means its card title, not the similarly spelt `lane`.
  const aliasHome = alias && childAccepting(path, alias);
  if (aliasHome) return { home: [...path, aliasHome], as: alias };
  const near = closest(key, Object.keys(fieldsAt(path)), 1)[0];
  if (near) return { home: path, as: near };
  const child = childAccepting(path, key);
  if (child) return { home: [...path, child], as: key };
  return path.length && Object.hasOwn(fieldsAt(enclosing(path)), key) ? { home: enclosing(path), as: key } : undefined;
}

const article = (t: string) => (/^[aeiou]/.test(t) ? `an ${t}` : `a ${t}`);

/** What is left to do for `field` to take `value` as it is: nothing, or a change of type; undefined where it can't go. */
function toFit(field: z.ZodType, value: unknown): string[] | undefined {
  // What is wrong inside a list or an object moves along with it, and is reported there.
  const wrong = field.safeParse(value).error?.issues.find((i) => !i.path.length && i.code !== 'unrecognized_keys');
  if (!wrong) return [];
  return wrong.code === 'invalid_type' ? [`make it ${article(wrong.expected)}`] : undefined;
}

function strayKeyFixes(input: unknown, path: Path, key: string): string[] {
  const drop = `remove "${key}" (not valid here; allowed: ${Object.keys(fieldsAt(path)).join(', ')})`;
  const meant = meantFor(path, key);
  if (!meant) return [drop];
  const { home, as } = meant;
  const fields = fieldsAt(home);
  const holder = valueAt(input, home);
  const retype = toFit(fields[as]!, valueAt(input, [...path, key]));
  if (!retype || (holder !== undefined && !isObject(holder))) return [drop];
  if (home === path) return [[`rename "${key}" to "${as}"`, ...retype].join(' and ')];
  // The enclosing object's own value says something else: a node's `kind` is not the diagram's.
  if (home.length < path.length) return holder && Object.hasOwn(holder, as) ? [drop] : [[`move "${key}" up to the enclosing object`, ...retype].join(' and '), `remove "${key}"`];
  const child = String(home.at(-1));
  const required = holder ? [] : Object.keys(fields).filter((f) => f !== as && !(fields[f] instanceof z.ZodOptional));
  const move = `move "${key}" into "${child}"${as === key ? '' : ` as "${as}"`}`;
  return [[move, ...retype, ...required.map((f) => `give "${child}" a "${f}"`)].join(' and '), `remove "${key}"`];
}

/** "the diagram", "item 2 of \"nodes\"" or "\"title\"" — how a fix names the value at `path`. */
function name(path: Path): string {
  const last = path.at(-1);
  if (last === undefined) return 'the diagram';
  return typeof last === 'number' ? `item ${last} of "${String(path.at(-2))}"` : `"${String(last)}"`;
}

const REFERS_TO: Record<string, string> = { from: 'nodes', to: 'nodes', group: 'groups', parent: 'groups', lane: 'lanes' };

/** A valid id in place of `raw`, one its collection doesn't use yet; the same one wherever `raw` is referred to. */
function validId(input: unknown, path: Path, raw: string): string {
  const key = String(path.findLast((k) => typeof k === 'string'));
  const items = valueAt(input, [key === 'id' ? path[0]! : (REFERS_TO[key] ?? key)]);
  const ids = new Set(Array.isArray(items) ? items.map((x) => valueAt(x, ['id'])) : []);
  return ids.has(raw) ? unusedId(toId(raw), ids) : toId(raw);
}

/** Starts read off a clock, in microseconds say, are all too big by about the same. */
function clockStart(input: unknown): number | undefined {
  const nodes = valueAt(input, ['nodes']);
  const starts = Array.isArray(nodes) ? nodes.map((n) => valueAt(n, ['start'])).filter((x) => typeof x === 'number') : [];
  const first = Math.min(...starts);
  return first > 0 && Math.max(...starts) - first <= LIMITS.time ? first : undefined;
}

const NUMERIC: ReadonlySet<string> = new Set(['number', 'int', 'bigint']);

function fixes(issue: z.core.$ZodIssue, received: unknown, input: unknown): string[] {
  const key = String(issue.path.at(-1) ?? 'value');
  switch (issue.code) {
    case 'invalid_type':
      return received === undefined && issue.path.length > 0
        ? [`add the required "${key}" field (${issue.expected})`]
        : [`make ${name(issue.path)} ${article(issue.expected)}`];
    case 'invalid_value': {
      const kind = valueAt(input, ['kind']) as DiagramKind;
      if (issue.path[0] === 'edges' && key === 'cardinality' && DIAGRAM_KINDS.includes(kind) && kind !== 'database') return ['remove "cardinality"'];
      if (issue.path[0] === 'edges' && key === 'kind' && kind === 'database') return ['remove "kind"'];
      if (issue.path[0] === 'edges' && key === 'kind' && kind === 'waterfall') return ['use one of: sync, async'];
      const values = issue.path[0] === 'nodes' && key === 'type' && DIAGRAM_KINDS.includes(kind) ? nodeTypes(kind) : issue.values.map(String);
      return [`use one of: ${values.join(', ')}`];
    }
    case 'too_big':
      if (issue.origin === 'array') return [`keep at most ${issue.maximum} items`];
      if (issue.path[0] === 'nodes' && key === 'start') {
        const first = clockStart(input);
        if (first !== undefined) return [`subtract ${first} from every "start"`];
      }
      if (NUMERIC.has(issue.origin)) return [`make "${key}" ${issue.inclusive ? 'at most' : 'less than'} ${issue.maximum}`];
      return [`shorten "${key}" to at most ${issue.maximum} characters`];
    case 'too_small':
      if (issue.origin === 'array') return [`add at least ${issue.minimum} item(s)`];
      if (NUMERIC.has(issue.origin)) return [`make "${key}" ${issue.inclusive ? 'at least' : 'greater than'} ${issue.minimum}`];
      return [`give "${key}" a non-empty value`];
    case 'invalid_format':
      if (issue.format === 'regex' && issue.pattern === String(ID_PATTERN))
        return [`use a lowercase id such as "${validId(input, issue.path, String(received))}"`];
      if (issue.format === 'regex' && issue.pattern === String(VISIBLE_TEXT)) return [`give "${key}" visible text`];
      // `source` has no other field, so removing just "url" would leave an invalid `source: {}`.
      if (issue.format === 'regex' && issue.pattern === String(HTTP_URL))
        return ['use an http(s) URL', `remove "${issue.path.at(-2) === 'source' ? 'source' : key}"`];
      if (issue.format === 'regex' && issue.pattern === String(REPO_PATH))
        return ['use a repo-relative path like "src/api/server.ts" (no "..", "\\", "://" or leading "/")'];
      return [`match ${issue.pattern ?? issue.format}`];
    case 'unrecognized_keys':
      return issue.keys.flatMap((k) => strayKeyFixes(input, issue.path, k));
    default:
      return ['fix the value to match stackmap.schema.json'];
  }
}

/** Zod issues → diagnostics: `schema/<zod issue code>`, subject = the offending path. */
export function schemaDiagnostics(issues: readonly z.core.$ZodIssue[], input: unknown): Diagnostic[] {
  // Below every safe integer a number breaks two minimums, and only the field's own says what to write.
  const telling = issues.filter((i) => !(i.code === 'too_small' && i.minimum === Number.MIN_SAFE_INTEGER));
  return telling.map((issue) => {
    const received = valueAt(input, issue.path);
    const { code, path, message, input: _input, ...rest } = issue as z.core.$ZodIssue & { input?: unknown };
    const evidence: Record<string, unknown> = { ...rest };
    // Primitives verbatim; objects and arrays by kind only, so evidence stays small.
    if (code !== 'unrecognized_keys') evidence.received = received !== null && typeof received === 'object' ? kindOf(received) : received === undefined ? 'missing' : received;
    return {
      code: `schema/${code}`,
      severity: 'error',
      subject: pointer(path),
      message: issue.code === 'invalid_type' ? `Expected ${issue.expected}, received ${received === undefined ? 'nothing' : kindOf(received)}` : message,
      evidence,
      allowedFixes: fixes(issue, received, input),
    } satisfies Diagnostic;
  });
}
