import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const zones = ['UTC', 'America/New_York', 'America/Los_Angeles', 'Pacific/Auckland', 'Asia/Kolkata', 'Pacific/Kiritimati'];
const jobs = [['brain-math.test.js', ['UTC']], ['brain-hologram.test.js', ['UTC']]];
for (const file of ['brain-store.test.js', 'brain-daily.test.js', 'brain-daily-store.test.js']) jobs.push([file, zones]);

let failed = 0;
for (const [file, tzs] of jobs) {
  for (const tz of tzs) {
    const res = spawnSync(process.execPath, [path.join(dir, file)], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
    const out = `${res.stdout}${res.stderr}`;
    if (res.status === 0) {
      const summary = out.split('\n').filter((l) => /passed$/.test(l.trim())).pop();
      console.log(`${tz.padEnd(20)} ${summary}`);
    } else {
      failed += 1;
      console.log(`${tz.padEnd(20)} FAILED ${file}\n${out}`);
    }
  }
}
if (failed) process.exitCode = 1;
