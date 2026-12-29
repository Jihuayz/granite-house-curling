// Granite House — entrypoint (Node 22, standard library only).
//
// The game itself is the static site under game/ beside this file:
// game/index.html plus its ES module, no library, no build step and
// no network request, so any static server can play it offline in a
// desktop browser. This program only hands the entry in: it copies
// game/ and screenshots/ into the output directory
// ($MAKEFUN_OUTPUT_DIR outside the grader, else /output) and writes
// dossier.json there with the vendored make.fun game library, under
// the scorer's caps. The same repository always writes the same
// dossier, byte for byte. The screenshots are real renders of the
// game's own staged scenes (?shot=aim|slide|house|score), cover first.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's caps: at most 4 screenshots of 256 KiB each, dossier
// text 160 KiB, and game/ at most 993 entries and 48 MiB in all.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  console.log(
    `granite-house: game, screenshots and dossier.json (${dossier.length} bytes) written to ${out}`,
  );
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`granite-house: dossier refused: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
