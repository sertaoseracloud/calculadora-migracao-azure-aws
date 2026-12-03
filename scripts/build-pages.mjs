// Monta o site estático em site/: frontend de public/, preços de data/ e a API do navegador.
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

rmSync('site', { recursive: true, force: true });
cpSync('public', 'site', { recursive: true });
mkdirSync('site/data', { recursive: true });
for (const f of ['prices.json', 'price-history.json']) cpSync(`data/${f}`, `site/data/${f}`);
writeFileSync('site/.nojekyll', '');
const html = readFileSync('site/index.html', 'utf8');
const tag = '<script src="js/app.js"></script>';
if (!html.includes(tag)) throw new Error('index.html sem a tag do app.js');
writeFileSync('site/index.html', html.replace(tag, `<script>window.CALC_STATIC = true;</script>
    ${tag}`));
execSync('npx vite build --config vite.pages.config.ts', { stdio: 'inherit' });
