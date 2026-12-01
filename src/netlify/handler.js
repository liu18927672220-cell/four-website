// Entry point used by netlify/functions/app.mjs. Production and previews keep separate data,
// so testing a change on a preview never touches the live site's requests and content.
import { getStore } from '@netlify/blobs';
import { purgeCache } from '@netlify/functions';
import { createRuntime, CACHE_TAG } from './runtime.js';
import { SETUP_CODE_HASH } from './setup-code.js';

const runtimes = new Map();

export default async function handler(request, context = {}) {
  const url = new URL(request.url);
  const deployContext = context.deploy?.context || '';
  const preview = deployContext
    ? deployContext !== 'production'
    : url.hostname.includes('--') && url.hostname.endsWith('.netlify.app');
  const name = preview ? 'four-data-preview' : 'four-data';

  let runtime = runtimes.get(name);
  if (!runtime) {
    const siteUrl = preview ? url.origin : context.site?.url || process.env.URL || url.origin;
    runtime = createRuntime({
      dataStore: getStore({ name, consistency: 'strong' }),
      uploadStore: getStore({ name: 'four-uploads' }),
      siteUrl: siteUrl.replace(/\/+$/, ''),
      setupCodeHash: SETUP_CODE_HASH,
      purge: () => purgeCache({ tags: [CACHE_TAG] }),
    });
    runtimes.set(name, runtime);
  }
  return runtime.handle(request, {
    ip: context.ip || '',
    waitUntil: typeof context.waitUntil === 'function' ? (p) => context.waitUntil(p) : undefined,
  });
}
