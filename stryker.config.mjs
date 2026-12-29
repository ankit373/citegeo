import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';

// Not src/ui or src/site: their tests assert on compiled source text, which instrumentation rewrites.
const scope = ['src/product', 'src/providers', 'src/core', 'src/config'];

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\n');
const isSource = (file) => file.endsWith('.ts') && !file.endsWith('.d.ts');

function changedSince(ref) {
  return git('diff', '--name-only', '--diff-filter=AMR', `${ref}...HEAD`, '--', ...scope).filter(isSource);
}

function shard(spec) {
  const [index, count] = spec.split('/').map(Number);
  if (!(count >= 1 && index >= 1 && index <= count)) throw new Error(`MUTATE_SHARD must be i/n, got "${spec}"`);
  const files = git('ls-files', '--', ...scope)
    .filter(isSource)
    .map((file) => ({ file, size: statSync(file).size }))
    .sort((a, b) => b.size - a.size || a.file.localeCompare(b.file));
  const shards = Array.from({ length: count }, () => ({ size: 0, files: [] }));
  for (const { file, size } of files) {
    const lightest = shards.reduce((min, s) => (s.size < min.size ? s : min));
    lightest.size += size;
    lightest.files.push(file);
  }
  return shards[index - 1].files;
}

function mutate() {
  if (process.env.MUTATE_SINCE) return changedSince(process.env.MUTATE_SINCE);
  if (process.env.MUTATE_SHARD) return shard(process.env.MUTATE_SHARD);
  return scope.map((dir) => `${dir}/**/*.ts`);
}

const shardSuffix = process.env.MUTATE_SHARD ? `-${process.env.MUTATE_SHARD.replace('/', '-of-')}` : '';

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: 'tap',
  buildCommand: 'tsc -p tsconfig.json',
  tap: {
    testFiles: ['dist/test/**/*.test.js'],
  },
  checkers: ['typescript'],
  tsconfigFile: 'tsconfig.json',
  mutate: mutate(),
  ignorePatterns: ['dist'],
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  incrementalFile: `reports/stryker-incremental${shardSuffix}.json`,
  thresholds: { high: 80, low: 60, break: null },
};
