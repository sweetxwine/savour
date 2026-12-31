// Renders the curated dish drawings to WebP with fine texture. Run after changing content/recipes.txt: npm run plates
import { chromium } from 'playwright'; import { build } from 'esbuild'; import sharp from 'sharp'; import { readFileSync, mkdirSync } from 'node:fs';
const root = new URL('../', import.meta.url).pathname, only = process.argv[2]?.split(',');
const { outputFiles } = await build({ entryPoints: [root + 'src/lib/plate.ts'], bundle: true, format: 'esm', write: false }); const { plateSvg, ingredientArt } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
mkdirSync(root + 'public/plates', { recursive: true }); const b = await chromium.launch({ args: ['--no-sandbox'] }), p = await b.newPage({ viewport: { width: 1000, height: 1000 } });
const data = JSON.parse(readFileSync(root + 'content/.plates.json'));
for (const i of data.ingredients) { if (only && !only.includes('ingredients')) break; await p.setContent(`<style>*{margin:0}svg{display:block}</style>${plateSvg(ingredientArt(i.slug, i.category, i.colour), i.slug, { rich: true, bare: true })}`); await sharp(await p.screenshot({ omitBackground: true })).resize(300).webp({ quality: 74, alphaQuality: 80 }).toFile(root + 'public/plates/i-' + i.slug + '.webp'); }
for (const { slug, art } of data.recipes) { if (only && !only.includes(slug)) continue;
  for (const bare of [false, true]) { await p.setContent(`<style>*{margin:0}svg{display:block}</style>${plateSvg(art, slug, { rich: true, bare })}`); const png = await p.screenshot({ omitBackground: true }); const name = root + 'public/plates/' + slug + (bare ? '-cut' : '');
    if (bare) await sharp(png).resize(640).webp({ quality: 80, alphaQuality: 85 }).toFile(name + '.webp'); else { await sharp(png).resize(900).webp({ quality: 74 }).toFile(name + '.webp'); await sharp(png).resize(420).webp({ quality: 72 }).toFile(name + '-s.webp'); } } }
await b.close();
