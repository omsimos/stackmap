import * as simpleIcons from 'simple-icons';
import { BRAND_SLUGS } from '../../core/src/brands';
import logoforge from './logoforge-marks.json';
import mitCopyrights from './mit-copyrights.json';

export interface BrandMark {
  title: string;
  path: string;
  license: string;
  source: string;
}

/** Licences that allow recolouring and redistribution; those that ask for credit get it in THIRD_PARTY_NOTICES.md. */
const SHIPPABLE = /^(CC0-1\.0|MIT|Apache-2\.0|Unlicense|CC-BY-(SA-)?\d\.\d)$/;

const fromSimpleIcons = new Map(Object.values(simpleIcons).map((i) => [i.slug, i]));
const fromLogoforge = new Map(Object.entries(logoforge));

function markOf(slug: string): BrandMark {
  const icon = fromSimpleIcons.get(slug);
  const mark = icon ? { title: icon.title, path: icon.path, license: icon.license?.type ?? 'CC0-1.0', source: icon.source } : fromLogoforge.get(slug);
  if (!mark) throw new Error(`neither simple-icons nor logoforge-marks.json has "${slug}"`);
  if (!SHIPPABLE.test(mark.license)) throw new Error(`"${slug}" is licensed ${mark.license}, which stackmap can't ship`);
  return mark;
}

export const brandMarks = (): [slug: string, mark: BrandMark][] => [...BRAND_SLUGS].sort().map((slug) => [slug, markOf(slug)]);

const MIT_COPYRIGHTS: Record<string, string> = mitCopyrights;

/** The licence's name, linked to its text, and for MIT the copyright line it requires. */
function licenceCell(slug: string, license: string): string {
  const creativeCommons = /^CC-(BY(?:-SA)?)-(\d\.\d)$/.exec(license);
  if (creativeCommons) return `[${license}](https://creativecommons.org/licenses/${creativeCommons[1]!.toLowerCase()}/${creativeCommons[2]}/)`;
  if (license === 'Apache-2.0') return '[Apache-2.0](#apache-license-20-brand-marks)';
  if (!MIT_COPYRIGHTS[slug]) throw new Error(`"${slug}" is MIT-licensed; add its copyright line to mit-copyrights.json`);
  return `MIT, © ${MIT_COPYRIGHTS[slug]}`;
}

/** The notices table of the marks whose licence asks for credit. */
export const creditTable = (): string =>
  [
    '| Mark | Licence | Source |',
    '|---|---|---|',
    ...brandMarks()
      .filter(([, m]) => m.license !== 'CC0-1.0' && m.license !== 'Unlicense')
      .map(([slug, m]) => `| ${m.title} (\`${slug}\`) | ${licenceCell(slug, m.license)} | ${m.source} |`),
  ].join('\n');
