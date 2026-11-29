#!/usr/bin/env node
// Screenshots one screen of the build for a design check: Dark and Light at
// 1440 and 390, four PNG files. The agent comparing the build with Figma runs
// it; the runner started the build and the browser and says where they are in
// the environment, so this script can only reach that build. It lives in src/
// because the runner Mac app bundles src/ and not scripts/.
//
//   node designCapture.mjs --screen <name> --path </route> [--click <css selector>]... [--links]
//
// Prints one JSON object: the screen, where the page ended up, the four files,
// and with --links the page's own links (to find a route with an id in it).

import { DESIGN_CHECK_FRAMES, DESIGN_CHECK_SCREEN } from '../../../packages/runner-protocol/index.mjs';
import { captureFrame } from './browser.mjs';
import { capturePaths, captureTarget } from './designCheck.mjs';

function parse(argv) {
  const options = { screen: '', path: '', clicks: [], links: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--links') options.links = true;
    else if (arg === '--screen') options.screen = argv[(index += 1)] ?? '';
    else if (arg === '--path') options.path = argv[(index += 1)] ?? '';
    else if (arg === '--click') options.clicks.push(argv[(index += 1)] ?? '');
    else throw new Error(`Unknown option ${arg}`);
  }
  return options;
}

async function main() {
  const options = parse(process.argv.slice(2));
  const port = Number(process.env.DESIGN_CHECK_BROWSER);
  const out = process.env.DESIGN_CHECK_OUT ?? '';
  if (!Number.isInteger(port) || port < 1 || !out) throw new Error('This script runs inside a design check only.');
  if (!DESIGN_CHECK_SCREEN.test(options.screen)) throw new Error('--screen is a short name like milestone-overview.');
  const url = captureTarget(process.env.DESIGN_CHECK_BASE_URL, options.path);
  const files = capturePaths(out, options.screen);
  const shots = [];
  let page = null;
  for (const frame of DESIGN_CHECK_FRAMES) {
    const taken = await captureFrame(port, {
      url,
      frame,
      file: files[frame.id],
      themeStorage: process.env.DESIGN_CHECK_THEME_STORAGE ?? '',
      clicks: options.clicks.filter(Boolean),
      links: options.links && page === null,
    });
    page ??= taken;
    shots.push({ frame: frame.id, file: files[frame.id], height: taken.height });
  }
  process.stdout.write(
    `${JSON.stringify({ screen: options.screen, path: options.path, finalUrl: page.finalUrl, title: page.title, shots, ...(page.links ? { links: page.links } : {}) }, null, 2)}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
