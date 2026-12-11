// The installer hooks (src-tauri/windows/hooks.nsh) compiled against a fake installation and run
// silently, case by case (test/installer/hooks-cases.mjs). The real installer never runs.
import { emit } from '../host.js';
import { describeError } from '../node/test.js';

export async function run() {
  const { runHookCases } = await import('/test/installer/hooks-cases.mjs');
  await runHookCases(async (name, fn) => {
    const start = performance.now();
    emit({ type: 'spin', text: `installer hooks · ${name}` });
    try {
      await fn();
      emit({ type: 'result', group: 'installer hooks', name, ok: true, skipped: false, ms: performance.now() - start });
    } catch (error) {
      emit({ type: 'result', group: 'installer hooks', name, ok: false, skipped: false, ms: performance.now() - start, error: describeError(error) });
    }
  });
}
