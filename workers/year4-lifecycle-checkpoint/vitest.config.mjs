import {defineWorkersConfig} from '@cloudflare/vitest-pool-workers/config';
export default defineWorkersConfig({test:{include:['test/runtime.test.mjs','test/recovery.test.mjs'],poolOptions:{workers:{wrangler:{configPath:'./wrangler.synthetic.toml'}}}}});
