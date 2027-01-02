// Runs before `next build`: every diagram, number and command the site shows comes from here.
import { mkdirSync, writeFileSync } from 'node:fs';
import { brandSprite, brandTitles, usedBrands } from '../lib/data/brands';
import { cliSamples } from '../lib/data/cli-samples';
import { diagnosticCodes } from '../lib/data/codes';
import { layoutSite, readSources } from '../lib/data/diagrams';
import { GENERATED_DIR } from '../lib/data/paths';
import { deliverReceipt, readTemplate, repairRound } from '../lib/data/receipt';
import { schemaReference } from '../lib/data/schema-ref';
import { staticDiagram } from '../lib/data/static-html';
import { installCommands, readCliVersion } from '../lib/data/version';

const version = readCliVersion();
const [diagrams, receipt, repair, cli] = await Promise.all([layoutSite(), deliverReceipt(readTemplate()), repairRound(), cliSamples()]);

mkdirSync(GENERATED_DIR, { recursive: true });
const write = (name: string, value: unknown) => writeFileSync(new URL(name, GENERATED_DIR), `${JSON.stringify(value)}\n`);
write('site.json', { version, install: installCommands(version), receipt, repair, cli, codes: diagnosticCodes() });
write('diagrams.json', diagrams);
write('schema.json', schemaReference());
write('sources.json', readSources());
const still: Record<string, ReturnType<typeof staticDiagram>> = { demo: staticDiagram('demo', diagrams.demo), quickStart: staticDiagram('quickStart', diagrams.quickStart) };
for (const group of ['gallery', 'examples', 'skill', 'checkout'] as const) {
  for (const [key, d] of Object.entries(diagrams[group])) still[`${group}/${key}`] = staticDiagram(`${group}/${key}`, d);
}
write('static.json', still);
write('brands.json', usedBrands(diagrams));
write('brand-titles.json', brandTitles());
writeFileSync(new URL('../public/brands.svg', import.meta.url), brandSprite());

console.log(`site data: stackmap ${version} · ${Object.keys(diagrams.gallery).length + Object.keys(diagrams.examples).length + Object.keys(diagrams.skill).length} diagrams · receipt ${receipt.sha256.slice(0, 12)}…`);
