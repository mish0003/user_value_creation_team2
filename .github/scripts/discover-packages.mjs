import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Tracked files avoid dependency folders and generated or uncommitted packages.
const trackedFiles = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
const packages = [];

for (const file of trackedFiles) {
  if (!file.endsWith('package.json')) continue;
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const scripts = manifest.scripts ?? {};
  if (!scripts.build) continue;

  const directory = dirname(file);
  if (!existsSync(join(directory, 'package-lock.json'))) {
    throw new Error(`Commit a package-lock.json for ${directory} before enabling its build`);
  }

  packages.push({
    directory,
    check: scripts['type-check'] ? 'type-check' : scripts.check ? 'check' : '',
    test: Boolean(scripts.test),
    lint: Boolean(scripts.lint)
  });
}

if (packages.length === 0) throw new Error('No runnable npm packages were discovered');
const matrix = JSON.stringify({ include: packages });
console.log(matrix);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${matrix}\n`);
}
