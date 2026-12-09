import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const IMAGES_DIR = path.join(ROOT_DIR, 'node_modules', '@screeps', 'renderer-metadata', 'images');
const ENTRY_FILE = path.join(ROOT_DIR, 'renderer-web', 'entry.ts');
const OUT_HTML_FILE = path.join(ROOT_DIR, 'assets', 'official-renderer.html');

const SVG_OPEN_TAG_RE = /<svg\b([^>]*)>/i;
const WIDTH_ATTR_RE = /(?:^|\s)width\s*=/i;
const HEIGHT_ATTR_RE = /(?:^|\s)height\s*=/i;
const VIEWBOX_ATTR_RE = /\bviewBox\s*=\s*(['"])\s*([^'"]+)\s*\1/i;

function parseViewBoxDimensions(attrs) {
  const match = VIEWBOX_ATTR_RE.exec(attrs);
  if (!match) return null;
  const parts = match[2]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4) return null;
  const [, , w, h] = parts;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return {
    width: String(parts[2]),
    height: String(parts[3]),
  };
}

function ensureSvgDimensions(svgText) {
  if (typeof svgText !== 'string' || !svgText) return svgText;
  const match = SVG_OPEN_TAG_RE.exec(svgText);
  if (!match) return svgText;

  const fullTag = match[0];
  const attrs = match[1] || '';
  const hasWidth = WIDTH_ATTR_RE.test(attrs);
  const hasHeight = HEIGHT_ATTR_RE.test(attrs);
  if (hasWidth && hasHeight) return svgText;

  const viewBoxDims = parseViewBoxDimensions(attrs);
  const widthVal = viewBoxDims?.width ?? '100';
  const heightVal = viewBoxDims?.height ?? '100';

  const additions = [];
  if (!hasWidth) additions.push(`width="${widthVal}"`);
  if (!hasHeight) additions.push(`height="${heightVal}"`);
  if (additions.length === 0) return svgText;

  const selfClosing = fullTag.endsWith('/>');
  const trimmedAttrs = selfClosing ? attrs.replace(/\/\s*$/, '').trimEnd() : attrs;
  const suffix = selfClosing ? '/>' : '>';
  const nextTag = `<svg${trimmedAttrs} ${additions.join(' ')}${suffix}`;

  return `${svgText.slice(0, match.index)}${nextTag}${svgText.slice(match.index + fullTag.length)}`;
}

function collectInlineResourceMap() {
  if (!fs.existsSync(IMAGES_DIR)) {
    throw new Error(`Missing @screeps/renderer-metadata images dir: ${IMAGES_DIR}`);
  }

  const files = fs
    .readdirSync(IMAGES_DIR)
    .filter(f => f.endsWith('.svg') || f.endsWith('.png'))
    .sort();

  const resourceMap = {};
  let svgCount = 0;
  let pngCount = 0;
  let fixedSvgCount = 0;

  for (const filename of files) {
    const ext = path.extname(filename).toLowerCase();
    const key = filename.slice(0, -ext.length);
    const fullPath = path.join(IMAGES_DIR, filename);

    if (ext === '.svg') {
      svgCount += 1;
      const rawSvg = fs.readFileSync(fullPath, 'utf8');
      const normalizedSvg = ensureSvgDimensions(rawSvg);
      if (normalizedSvg !== rawSvg) fixedSvgCount += 1;
      const b64 = Buffer.from(normalizedSvg, 'utf8').toString('base64');
      resourceMap[key] = `data:image/svg+xml;base64,${b64}`;
    } else if (ext === '.png') {
      pngCount += 1;
      const buf = fs.readFileSync(fullPath);
      const b64 = buf.toString('base64');
      resourceMap[key] = `data:image/png;base64,${b64}`;
    }
  }

  return {resourceMap, svgCount, pngCount, fixedSvgCount};
}

function escapeInlineScript(code) {
  return code.replace(/<\/script/gi, '<\\/script');
}

async function main() {
  const {resourceMap, svgCount, pngCount, fixedSvgCount} = collectInlineResourceMap();

  const result = await esbuild.build({
    entryPoints: [ENTRY_FILE],
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['safari15', 'chrome96'],
    legalComments: 'none',
    logLevel: 'warning',
  });

  if (!result.outputFiles || result.outputFiles.length === 0) {
    throw new Error('esbuild produced no output bundle');
  }

  const bundledJs = escapeInlineScript(result.outputFiles[0].text);
  const inlineResourcesJs = escapeInlineScript(
    `window.__SCREEPS_INLINE_RESOURCES__=${JSON.stringify(resourceMap)};`,
  );

  const html = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">',
    '<title>Screeps Official Renderer</title>',
    '<style>',
    '*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}',
    'html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0D1017;touch-action:none;user-select:none;-webkit-user-select:none;overscroll-behavior:none;}',
    '#viewport{position:relative;width:100%;height:100%;overflow:hidden;background:#0D1017;touch-action:none;}',
    '#world-canvas{position:absolute;inset:0;width:100%;height:100%;display:none;pointer-events:none;}',
    '#stage-clip{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none;}',
    '#stage-host{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;}',
    '#overlay-canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}',
    '</style>',
    '</head>',
    '<body>',
    '<div id="viewport">',
    '<canvas id="world-canvas"></canvas>',
    '<div id="stage-clip"><div id="stage-host"></div></div>',
    '<canvas id="overlay-canvas"></canvas>',
    '</div>',
    `<script>${inlineResourcesJs}</script>`,
    `<script>${bundledJs}</script>`,
    '</body>',
    '</html>',
  ].join('');

  fs.mkdirSync(path.dirname(OUT_HTML_FILE), {recursive: true});
  fs.writeFileSync(OUT_HTML_FILE, html, 'utf8');

  const sizeBytes = Buffer.byteLength(html, 'utf8');
  const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(2);
  const jsMb = (Buffer.byteLength(bundledJs, 'utf8') / (1024 * 1024)).toFixed(2);
  const resMb = (Buffer.byteLength(inlineResourcesJs, 'utf8') / (1024 * 1024)).toFixed(2);

  console.log(
    `[build:renderer] Built ${path.relative(ROOT_DIR, OUT_HTML_FILE)} (${sizeMb} MB total: ${jsMb} MB JS + ${resMb} MB inline assets; ${svgCount} SVGs [${fixedSvgCount} normalized] + ${pngCount} PNGs)`,
  );
}

main().catch(err => {
  console.error('[build:renderer] Failed:', err);
  process.exit(1);
});
