// engine/lib.mjs — finding things: the repo, the plugin, a machine's folder and its manifest.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// The plugin member, for the fixtures, the reference decide.jq and repos.sh: SETTLE_PLUGIN_ROOT, else the
// workspace's sibling member (this repo is the workspace's jira-sdlc-machines/).
export const PLUGIN = process.env.SETTLE_PLUGIN_ROOT || resolve(REPO, '..', 'jira-sdlc-plugin');

export function machineDir(arg) {
  const d = isAbsolute(arg) ? arg : existsSync(resolve(arg)) ? resolve(arg) : join(REPO, 'machines', arg);
  if (!existsSync(join(d, 'machine.json'))) throw new Error(`no machine.json in ${d}`);
  return d;
}

export function loadMachine(arg) {
  const dir = machineDir(arg);
  const manifest = JSON.parse(readFileSync(join(dir, 'machine.json'), 'utf8'));
  const path = (p) => (p ? (p.includes('${PLUGIN}') ? p.replace('${PLUGIN}', PLUGIN) : join(dir, p)) : null);
  const rules = JSON.parse(readFileSync(path(manifest.rules), 'utf8'));
  return { dir, manifest, rules, path };
}
