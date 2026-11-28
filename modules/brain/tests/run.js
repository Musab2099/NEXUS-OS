import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const jobs = ['brain-gateway.test.js', 'brain-sql.test.js'];
let failed = 0;
for (const file of jobs) {
  const result = spawnSync(process.execPath, [path.join(dir, file)], { encoding: 'utf8' });
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
  if (result.status !== 0) failed += 1;
}
if (failed) process.exitCode = 1;
