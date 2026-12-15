import { createStudentRuntime } from './lib/runtime.mjs';
import { createTrialRuntime } from './lib/trial-runtime.mjs';
import { createVrHowToRuntime } from './lib/vr-howto-runtime.mjs';
import { createQuizRuntime } from './lib/quiz-runtime.mjs';
import { createTrialQuizRuntime } from './lib/trial-quiz-runtime.mjs';
import { createVrMasteryRuntime } from './lib/vr-mastery-runtime.mjs';
import { kvReadStore, resolveCurrentScope } from './lib/read-model-resolver.mjs';

const baseRuntime = createStudentRuntime();
const trialRuntime = createTrialRuntime(baseRuntime);
const vrRuntime = createVrHowToRuntime(trialRuntime);
const quizRuntime = createQuizRuntime(vrRuntime);
const trialQuizRuntime = createTrialQuizRuntime(quizRuntime);
const runtime = createVrMasteryRuntime(trialQuizRuntime);

async function warmPreparedGlobal(env) {
  try {
    const global = await resolveCurrentScope(kvReadStore(env?.READ_MODELS_KV), 'global');
    return global?.payload?.kind === 'prepared-global-read-model' ? global : null;
  } catch {
    // Home keeps its normal failure semantics. A later catalogue request will
    // surface a genuine global-model failure through the Student Runtime.
    return null;
  }
}

export { createStudentRuntime, createTrialRuntime, createVrHowToRuntime, createQuizRuntime, createTrialQuizRuntime };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const authenticatedHome = request.method === 'GET'
      && url.pathname === '/api/v2/student/home'
      && /(?:^|;\s*)fpt_session=/.test(request.headers.get('cookie') || '');

    if (!authenticatedHome) return runtime.fetch(request, env);

    // Warm the stable global prepared model in parallel with the compact Home
    // snapshot. No catalogue data is serialised to the browser and subject
    // selection remains entirely local. This removes the first Year/Level
    // request's otherwise-sequential global pointer + envelope KV cold read.
    const responsePromise = runtime.fetch(request, env);
    await warmPreparedGlobal(env);
    return responsePromise;
  }
};
