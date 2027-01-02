const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const USED = join(__dirname, '../generated/brands.json');

/** Stands in for the viewer's brands.gen.ts (~1 MB) with the marks the site's diagrams draw. */
module.exports = function usedBrandsLoader() {
  this.addDependency(USED);
  return `export const BRANDS = ${readFileSync(USED, 'utf8')};`;
};
