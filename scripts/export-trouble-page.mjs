// node --experimental-strip-types --no-warnings scripts/export-trouble-page.mjs [--check]
// The page the edge gives somebody when it can't reach the website and has no copy of what they asked for (infra/fastly.tf):
// src/lib/troublePage.ts', written to infra/trouble.html, with __STATUS__ where Terraform puts the status page's address.
// CI runs it with --check and fails when the copy is out of step.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { TROUBLE_SCRIPT, troublePage } from '../src/lib/troublePage.ts';

const file = new URL('../infra/trouble.html', import.meta.url);
const html = troublePage({ status: '__STATUS__', scriptHash: crypto.createHash('sha256').update(TROUBLE_SCRIPT, 'utf8').digest('base64') });
// what it's written in there (a VCL long string) ends at the first quote and closing brace together
if (html.includes('"}')) throw new Error('the page has "} in it, which would end it early at the edge');
if (html.split('__STATUS__').length !== 2) throw new Error("the page doesn't say where to see what's happening");
if (process.argv.includes('--check')) {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== html) {
    console.error('infra/trouble.html is out of step: run node --experimental-strip-types --no-warnings scripts/export-trouble-page.mjs');
    process.exit(1);
  }
  console.log('infra/trouble.html is up to date.');
} else {
  fs.writeFileSync(file, html);
  console.log('wrote infra/trouble.html');
}
