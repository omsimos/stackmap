import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateCommand } from '../../../packages/cli/src/commands';
import { DEMO, QUICK_START } from './paths';

export interface CliSamples {
  /** one terminal per diagnostic family, each `stackmap validate` on the demo with one thing broken */
  families: Record<'schema' | 'refs' | 'semantics' | 'card-fit', string[]>;
  /** `validate --json` on the quick start with its edge pointing at a mistyped node */
  json: string;
}

type Draft = { nodes: { id: string; type: string; card: { title: string; subtitle?: string } }[]; edges: { id: string; to: string }[] };

/** The lines `stackmap validate` prints for the diagram in `file` once `edit` has broken it. */
export async function validateLines(file: URL, edit: (d: Draft) => void = () => {}, json = false): Promise<string[]> {
  const draft = JSON.parse(readFileSync(file, 'utf8')) as Draft;
  edit(draft);
  const copy = join(mkdtempSync(join(tmpdir(), 'stackmap-site-')), 'diagram.json');
  writeFileSync(copy, JSON.stringify(draft));
  return (await validateCommand(copy, { json })).stdout.trimEnd().split('\n');
}

export const mistypeOrders = (edge: string) => (d: Draft) => {
  const e = d.edges.find((x) => x.id === edge);
  if (!e) throw new Error(`diagram lost its ${edge} edge, which a docs sample breaks`);
  e.to = 'orders-db';
};

/** Real CLI output for the docs' terminals, so a changed message or fix shows up in the docs at the next build. */
export async function cliSamples(): Promise<CliSamples> {
  const [schema, refs, semantics, cardFit, json] = await Promise.all([
    validateLines(DEMO, (d) => void (d.nodes[1]!.type = 'servce')),
    validateLines(DEMO, mistypeOrders('e-api-orders')),
    validateLines(DEMO, (d) => void d.nodes.push({ id: 'audit', type: 'storage', card: { title: 'Audit log', subtitle: 'S3 bucket' } })),
    validateLines(DEMO, (d) => void (d.nodes[0]!.card.subtitle = 'REST API for the storefront, admin and partner apps')),
    validateLines(QUICK_START, mistypeOrders('api-db'), true),
  ]);
  return { families: { schema, refs, semantics, 'card-fit': cardFit }, json: json.join('\n') };
}
