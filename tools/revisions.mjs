import { createHash } from 'node:crypto';
import { posix } from 'node:path';

// Stamp local application modules and styles at build time. Work from leaves
// to the entry point so a changed import also invalidates every parent URL.
const reference =
  /(\b(?:from\s+|import\s*(?:\(\s*)?|(?:src|href)=)['"])(\.\.?\/[\w./-]+\.(?:m?js|css))(?:\?v=[\w.-]+)?(?=['"])/g;

export function versionSources(sources) {
  const output = new Map();
  const versions = new Map();
  const visiting = new Set();
  function compile(name) {
    if (versions.has(name)) return versions.get(name);
    if (visiting.has(name)) throw Error('Circular application import: ' + name);
    visiting.add(name);
    const input = sources.get(name);
    const text = /\.(?:html|mjs)$/.test(name)
      ? input.replace(reference, (match, prefix, url) => {
          const target = posix.join(posix.dirname(name), url);
          if (target.startsWith('vendor/')) return match;
          if (!sources.has(target)) throw Error('Missing application file: ' + target);
          return prefix + url + '?v=' + compile(target);
        })
      : input;
    const version = createHash('sha256').update(text).digest('hex').slice(0, 16);
    versions.set(name, version);
    output.set(name, text);
    visiting.delete(name);
    return version;
  }
  for (const name of sources.keys()) compile(name);
  return output;
}
