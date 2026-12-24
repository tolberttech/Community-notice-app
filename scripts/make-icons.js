// Draws the app icons. Run `npm run icons` after changing the logo.
import sharp from 'sharp';

const cloth = (y) => [[60, 18], [96, 18], [170, 50], [234, 12], [262, 12], [330, 50], [404, 18], [440, 18]]
  .map(([x, w], i) => `<rect x="${x}" y="${y}" width="${w}" height="36" fill="${[2, 5].includes(i) ? '#8fa0f0' : '#fff'}"/>`).join('');
const hut = (scale) => `<g transform="translate(256 232) scale(${scale}) translate(-12 -12)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 9 12 3l9.500 6M5 9v12M19 9v12"/><path fill="#fff" d="M8.500 11.500h7v6h-7z"/></g>`;
const svg = (scale, band, bg = '<rect width="512" height="512" fill="#1f2766"/>') => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">${bg}${hut(scale)}${band}</svg>`);

const out = (name) => new URL(`../public/${name}`, import.meta.url).pathname;
await sharp(svg(14, cloth(428))).png({ palette: true }).toFile(out('icon-512.png'));
await sharp(svg(14, cloth(428))).resize(192).png({ palette: true }).toFile(out('icon-192.png'));
await sharp(svg(11, '')).png({ palette: true }).toFile(out('icon-mask.png'));
await sharp(svg(19, '', '')).resize(96).png().toFile(out('badge.png'));
