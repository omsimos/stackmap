import { BRAND_SLUGS } from '@stackmap/core';
import { levenshtein } from '../util';

const SLUGS: ReadonlySet<string> = new Set(BRAND_SLUGS);

const ALIASES: Record<string, string> = {
  amazon: 'amazonwebservices',
  aws: 'amazonwebservices',
  azure: 'microsoftazure',
  cockroachdb: 'cockroachlabs',
  gcp: 'googlecloud',
  golang: 'go',
  gha: 'githubactions',
  k8s: 'kubernetes',
  kube: 'kubernetes',
  mongo: 'mongodb',
  mosquitto: 'eclipsemosquitto',
  nats: 'natsdotio',
  openshift: 'redhatopenshift',
  otel: 'opentelemetry',
  psql: 'postgresql',
  sonarqube: 'sonarqubeserver',
  traefik: 'traefikproxy',
};

const MAKERS = ['apache', 'amazon', 'aws', 'microsoft', 'google', 'googlecloud'];

/** Slugs for the same product under another name. */
function sameProduct(name: string): string[] {
  const stem = name.replace(/(dot)?js$/, '') || name;
  const names = [name, ALIASES[name], ...MAKERS.map((maker) => maker + name), stem, `${stem}dotjs`, `${stem}js`];
  return [...new Set(names)].filter((n): n is string => n !== undefined && SLUGS.has(n));
}

/** Slugs a typo away. With hundreds of brands most short names are two edits from an unrelated one. */
function misspelt(name: string): string[] {
  if (name.length < 5) return [];
  const max = name.length < 9 ? 1 : 2;
  const spare = Math.ceil(name.length / 2);
  return BRAND_SLUGS.filter((s) => s[0] === name[0])
    .map((s) => ({ s, d: s.startsWith(name) && s.length - name.length <= spare ? 1 : levenshtein(name, s) }))
    .filter(({ d }) => d <= max)
    .sort((a, b) => a.d - b.d)
    .map(({ s }) => s);
}

/** Up to three slugs that `brand` probably meant; none when the nearest would be another company's logo. */
export function closestBrands(brand: string): string[] {
  const name = brand.toLowerCase().replace(/\.(?=js|io|net)/g, 'dot').replaceAll('+', 'plus').replaceAll('#', 'sharp').replace(/[^a-z0-9]/g, '');
  if (!name) return [];
  const same = sameProduct(name);
  return (same.length ? same : misspelt(name)).slice(0, 3);
}
