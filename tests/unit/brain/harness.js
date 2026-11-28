export function createSuite(name) {
  const tests = [];
  function test(label, fn) {
    tests.push({ label, fn });
  }
  async function run() {
    let passed = 0;
    let failed = 0;
    for (const entry of tests) {
      try {
        await entry.fn();
        passed += 1;
      } catch (err) {
        failed += 1;
        console.error(`FAIL [${name}] ${entry.label}`);
        console.error(err);
      }
    }
    if (failed > 0) {
      console.log(`${name}: ${passed}/${tests.length} passed, ${failed} failed`);
      process.exitCode = 1;
    } else {
      console.log(`${name}: ${passed} passed`);
    }
  }
  return { test, run };
}
