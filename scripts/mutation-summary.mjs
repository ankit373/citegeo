// Turns Stryker's JSON report into Markdown for a job summary. Report only:
// it never sets a failing exit code on a low score.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

const reportPath = process.argv[2] ?? 'reports/mutation/mutation.json';
const survivorLimit = Number(process.argv[3] ?? 50);

if (!existsSync(reportPath)) {
  console.log(`No mutation report at \`${reportPath}\`. The run did not finish.`);
  process.exit(0);
}

const report = JSON.parse(await readFile(reportPath, 'utf8'));

const detectedStates = new Set(['Killed', 'Timeout']);
const rows = [];
const survivors = [];
const total = { detected: 0, survived: 0, noCoverage: 0, invalid: 0 };

for (const [file, { mutants }] of Object.entries(report.files).sort()) {
  const row = { file, detected: 0, survived: 0, noCoverage: 0, invalid: 0 };
  for (const mutant of mutants) {
    if (detectedStates.has(mutant.status)) row.detected++;
    else if (mutant.status === 'Survived') row.survived++;
    else if (mutant.status === 'NoCoverage') row.noCoverage++;
    else row.invalid++;
    if (mutant.status === 'Survived' || mutant.status === 'NoCoverage') {
      survivors.push({ file, mutant });
    }
  }
  for (const key of Object.keys(total)) total[key] += row[key];
  rows.push(row);
}

// Mutation score as Stryker defines it: detected over detected plus undetected.
const score = ({ detected, survived, noCoverage }) => {
  const valid = detected + survived + noCoverage;
  return valid === 0 ? 'n/a' : `${((100 * detected) / valid).toFixed(2)}%`;
};

const cell = (text) => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ');

const lines = [
  '## Mutation testing',
  '',
  `Score **${score(total)}**: ${total.detected} detected, ${total.survived} survived, ` +
    `${total.noCoverage} with no coverage, ${total.invalid} invalid.`,
  '',
  '| File | Score | Detected | Survived | No coverage |',
  '| --- | --- | --- | --- | --- |',
  ...rows.map((r) => `| ${cell(r.file)} | ${score(r)} | ${r.detected} | ${r.survived} | ${r.noCoverage} |`),
  '',
];

if (survivors.length > 0) {
  lines.push(`### Undetected mutants (${survivors.length})`, '');
  lines.push('| Where | Mutator | Status | Replacement |', '| --- | --- | --- | --- |');
  for (const { file, mutant } of survivors.slice(0, survivorLimit)) {
    const where = `${file}:${mutant.location.start.line}:${mutant.location.start.column}`;
    const replacement = cell(mutant.replacement ?? '').replaceAll('`', "'").slice(0, 120);
    lines.push(`| ${cell(where)} | ${mutant.mutatorName} | ${mutant.status} | \`${replacement}\` |`);
  }
  if (survivors.length > survivorLimit) {
    lines.push('', `${survivors.length - survivorLimit} more in the HTML report.`);
  }
}

console.log(lines.join('\n'));
