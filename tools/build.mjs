import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { versionSources } from './revisions.mjs';
import manifest from './site.json' with { type: 'json' };
const target = '_site';
const sources = new Map();
const files = new Set([...manifest.source, ...Object.keys(manifest.assets)]);
function audit(dir, prefix = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) audit(join(dir, entry.name), name + '/');
    else if (!entry.isFile() || !files.has(name) || fs.statSync(join(dir, entry.name)).nlink !== 1)
      throw Error('Unexpected output: ' + name);
  }
}
fs.mkdirSync(target, { recursive: true });
if (fs.lstatSync(target).isSymbolicLink()) throw Error('Invalid build directory');
audit(target);
for (const name of files) {
  if (
    !/^[\w./-]+$/.test(name) ||
    name.includes('..') ||
    name.startsWith('/') ||
    !fs.lstatSync(name).isFile() ||
    fs.realpathSync(name) !== join(process.cwd(), name)
  )
    throw Error(name);
  const data = fs.readFileSync(name);
  if (
    manifest.assets[name] &&
    createHash('sha256').update(data).digest('hex') !== manifest.assets[name]
  )
    throw Error('Asset changed: ' + name);
  if (manifest.assets[name]) write(name, data);
  else sources.set(name, data.toString('utf8'));
}
for (const [name, text] of versionSources(sources)) write(name, text);
function write(name, data) {
  const dest = join(target, name);
  fs.mkdirSync(dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data);
}
console.log('Pages files:', files.size);
