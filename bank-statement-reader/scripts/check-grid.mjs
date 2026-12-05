// Fails if a size in src/styles.css is off the 4px grid.
// Hairlines (borders, outlines, strokes, shadows, underline offsets), 1px screen-reader sizes and
// pill radii (999px) are exempt. Text may be 14px: its line height (20px) is still on the grid.
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const EXEMPT = /^(border(-(top|right|bottom|left))?(-width)?|outline(-offset)?|stroke(-width)?|box-shadow|text-underline-offset|text-decoration-thickness|clip)$/;
const bad = [];
for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  for (const decl of body.split(';')) {
    const [prop, ...rest] = decl.split(':');
    const name = prop?.trim();
    const value = rest.join(':');
    if (!name || !value || EXEMPT.test(name)) continue;
    for (const [, n] of value.matchAll(/(-?\d*\.?\d+)px/g)) {
      const v = Math.abs(Number(n));
      const srOnly = selector.includes('.sr-only') || (name === 'min-width' && v === 1) || (name === 'margin-left' && v === 1)
        || (name === 'font-size' && v === 14) || (name === 'border-radius' && v === 999);
      if (v % 4 !== 0 && !srOnly) bad.push(`${selector.trim().split('\n').pop()} { ${name}: ${value.trim()} }`);
    }
    if (/\d(rem|em)\b/.test(value) && !/^(dy|letter-spacing)$/.test(name) && !value.includes('round(')) {
      bad.push(`${selector.trim().split('\n').pop()} { ${name}: ${value.trim()} } uses rem/em`);
    }
  }
}
if (bad.length) {
  console.error(`Off the 4px grid (${bad.length}):\n  ${bad.join('\n  ')}`);
  process.exit(1);
}
console.log('All sizes in src/styles.css are on the 4px grid.');
