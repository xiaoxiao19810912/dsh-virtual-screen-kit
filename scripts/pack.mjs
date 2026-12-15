import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, 'release');
fs.mkdirSync(out, { recursive: true });
for (const name of ['dsh-fixed-screen-flows', 'dsh-screen-cost-optimizer']) {
  const dir = path.join(root, 'packages', name);
  const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  execFileSync('npm', ['pack', dir, '--pack-destination', out], { cwd: root, stdio: 'pipe' });
  fs.renameSync(path.join(out, `${name}-${version}.tgz`), path.join(out, `${name}.tgz`));
  console.log(`${name}.tgz (${fs.statSync(path.join(out, `${name}.tgz`)).size} bytes)`);
}
