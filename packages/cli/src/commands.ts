import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { compareDiagrams, type DiagramDraft, type LaidOutDiagram } from '@stackmap/core';
import { isLarge, layoutComparison, layoutDiagram } from '@stackmap/layout';
import { validateDiagram, type Diagnostic, type ValidationResult } from '@stackmap/schema';
import { embedDiagram } from './embed';
import { changeSummary, formatDiagnostic, summary } from './format';
import { CliError, CompareError, readText, writeAtomic } from './io';
import { locateJsonError } from './json-error';
import { printable, printableJson } from './printable';
import { plain, type Style } from './style';

export interface CommandResult {
  code: 0 | 1 | 2;
  stdout: string;
  stderr: string;
}

const validateFile = (path: string): ValidationResult => validateText(readText(path));

export function validateText(text: string): ValidationResult {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    const { line, column, expected } = locateJsonError(text);
    const diagnostic: Diagnostic = {
      code: 'schema/invalid-json',
      severity: 'error',
      subject: '',
      message: `Not valid JSON at line ${line}, column ${column}: expected ${expected}`,
      evidence: { line, column, expected },
      allowedFixes: [`fix the JSON syntax at line ${line}, column ${column}`],
    };
    return { ok: false, diagnostics: [diagnostic] };
  }
  return validateDiagram(input);
}

// Exit 1 means "the diagram has errors" to the agent loop, so every other failure must be exit 2.
export const failure = (e: unknown): CommandResult => ({
  code: 2,
  stdout: '',
  stderr: `stackmap: ${e instanceof CliError ? '' : 'internal error: '}${printable((e as Error).message)}\n`,
});

/** Where a write to `p` lands, counting each folder that isn't there yet as the plain one it will be made as. */
function landing(p: string): string {
  try {
    // .native also resolves the name to its case on disk: on macOS and Windows `D.JSON` can be `d.json`.
    return realpathSync.native(p);
  } catch {
    const folder = dirname(p);
    if (folder === p) return resolve(p);
    const made = join(landing(folder), basename(p));
    return made === p ? p : landing(made);
  }
}

const report = (diagnostics: Diagnostic[]) => diagnostics.map((d) => `${formatDiagnostic(d)}\n`).join('');
const validationReport = (diagnostics: Diagnostic[]) => `${report(diagnostics)}${summary(diagnostics)}\n`;

export async function validateCommand(path: string, { json }: { json: boolean }): Promise<CommandResult> {
  try {
    const { ok, diagnostics } = validateFile(path);
    const stdout = json ? `${printableJson({ ok, diagnostics })}\n` : validationReport(diagnostics);
    return { code: ok ? 0 : 1, stdout, stderr: '' };
  } catch (e) {
    return failure(e);
  }
}

/** Tells `progress` a large layout is starting: the result only prints once it is done, and a big diagram looks hung. */
function announceLayout(draft: DiagramDraft, progress?: (line: string) => void): void {
  if (progress && isLarge(draft))
    progress(`laying out ${draft.nodes.length} nodes and ${draft.edges.length} connections; a diagram this size can take a while`);
}

/** The earlier version a comparison starts from. It is taken as it is: only what stops it being drawn is reported. */
export function readEarlier(path: string): DiagramDraft {
  const { ok, diagram, diagnostics } = validateFile(path);
  if (ok && diagram) return diagram;
  const errors = diagnostics.filter((d) => d.severity === 'error');
  throw new CliError(`can't compare with ${path}: ${errors.length === 1 ? 'it has an error' : `it has ${errors.length} errors`}, the first ${errors[0]!.code} at ${errors[0]!.subject || '(root)'}: ${errors[0]!.message}`);
}

function layOut(draft: DiagramDraft, earlier: DiagramDraft | undefined, progress?: (line: string) => void): Promise<LaidOutDiagram> {
  if (!earlier) {
    announceLayout(draft, progress);
    return layoutDiagram(draft);
  }
  if (earlier.kind !== draft.kind) throw new CompareError(`can't compare: the two are not of one kind (${earlier.kind}, then ${draft.kind})`);
  const comparison = compareDiagrams(earlier, draft);
  const tooMany = validateDiagram(comparison.draft).diagnostics.find((d) => d.severity === 'error' && (d.subject === '/nodes' || d.subject === '/edges'));
  if (tooMany) throw new CompareError(`the two versions have too little in common to draw as one diagram: ${tooMany.message}`);
  announceLayout(comparison.draft, progress);
  return layoutComparison(comparison);
}

/** Validate, lay out and embed: the HTML is present exactly when the diagram has no errors. */
export async function buildHtml(
  text: string,
  template: string,
  progress?: (line: string) => void,
  earlier?: DiagramDraft,
): Promise<ValidationResult & { html?: string; changes?: LaidOutDiagram['changes'] }> {
  const result = validateText(text);
  if (!result.ok || !result.diagram) return result;
  const laid = await layOut(result.diagram, earlier, progress);
  return { ...result, html: embedDiagram(template, laid), changes: laid.changes };
}

export async function deliverCommand(
  path: string,
  {
    template,
    out,
    compare,
    style = plain,
    open,
    progress,
  }: {
    template: string;
    out?: string;
    /** an earlier version to show the changes from */
    compare?: string;
    style?: Style;
    /** opens the written file (deliver --open): null once it did, else why it couldn't */
    open?: (file: string) => Promise<string | null>;
    /** a line to show the user now, not with the result */
    progress?: (line: string) => void;
  },
): Promise<CommandResult> {
  try {
    const target = out ?? path.slice(0, path.length - extname(path).length) + '.html';
    if (landing(target) === landing(path)) throw new CliError(`refusing to overwrite the input ${path}; pass -o <out.html>`);
    if (compare !== undefined && landing(target) === landing(compare)) throw new CliError(`refusing to overwrite the earlier version ${compare}; pass -o <out.html>`);
    const { html, diagnostics, changes } = await buildHtml(readText(path), template, progress, compare === undefined ? undefined : readEarlier(compare));
    // Diagnostics go to stderr so stdout carries only the receipt.
    if (html === undefined) return { code: 1, stdout: '', stderr: validationReport(diagnostics) };
    writeAtomic(target, html);
    const bytes = Buffer.byteLength(html);
    const sha = createHash('sha256').update(html).digest('hex');
    // The file is written either way, so a browser that won't open is a warning, not a failure.
    const unopened = open ? await open(target) : null;
    const warning = unopened ? `${printable(`warning: couldn't open ${target} in a browser (${unopened})`)}\n` : '';
    const compared = changes ? `compared with ${printable(compare!)} · ${changeSummary(changes)}\n` : '';
    return { code: 0, stdout: `delivered ${style.path(printable(target))} · sha256 ${sha} · ${bytes} bytes\n${compared}`, stderr: report(diagnostics) + warning };
  } catch (e) {
    return failure(e);
  }
}
