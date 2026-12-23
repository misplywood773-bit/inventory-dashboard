// GET  -> { backend, version, empty?, xlsx? | tables? }
// PUT  { version, force, xlsx? | tables? } -> { version }   (409 when the server copy changed)
import { verify, send } from './_lib.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

/* ---------- GitHub: one .xlsx file in a PRIVATE repository; the blob sha is the version ---------- */
const github = {
  async api(path, options = {}) {
    const { GITHUB_TOKEN, GITHUB_REPO } = process.env;
    return fetch(`https://api.github.com/repos/${GITHUB_REPO}/${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'inventory-sync' },
    });
  },
  path: () => (process.env.GITHUB_FILE || 'data/inventory.xlsx').split('/').map(encodeURIComponent).join('/'),
  branch: () => process.env.GITHUB_BRANCH || 'main',

  async head() {
    const r = await this.api(`contents/${this.path()}?ref=${encodeURIComponent(this.branch())}`);
    if (r.status === 404) return null;
    if (!r.ok) throw fail(502, `GitHub read failed (${r.status}). Check GITHUB_TOKEN and GITHUB_REPO.`);
    return r.json();
  },
  async read() {
    const file = await this.head();
    if (!file) {
      // A missing file and a wrong repository both give 404; tell them apart.
      const repo = await this.api(`branches/${encodeURIComponent(this.branch())}`);
      if (!repo.ok) throw fail(502, 'GitHub repository or branch not found. Check GITHUB_REPO, GITHUB_BRANCH and the token.');
      return { empty: true, version: null };
    }
    let content = file.content;
    if (!content) { // files over 1 MB are only available from the blob endpoint
      const r = await this.api(`git/blobs/${file.sha}`);
      if (!r.ok) throw fail(502, `GitHub read failed (${r.status}).`);
      content = (await r.json()).content;
    }
    return { version: file.sha, xlsx: content.replace(/\s/g, '') };
  },
  async write({ version, force, xlsx }, user) {
    if (typeof xlsx !== 'string' || !xlsx.startsWith('UEs')) throw fail(400, 'Expected an .xlsx payload.');
    const current = await this.head();
    const sha = current ? current.sha : null;
    if (!force && sha !== (version || null)) throw fail(409, 'The server copy has changed.');
    const r = await this.api(`contents/${this.path()}`, {
      method: 'PUT',
      body: JSON.stringify({ message: `Inventory update by ${user.username}`, content: xlsx, branch: this.branch(), ...(sha ? { sha } : {}) }),
    });
    if (r.status === 409 || r.status === 422) throw fail(409, 'The server copy has changed.');
    if (!r.ok) throw fail(502, `GitHub write failed (${r.status}). Does the token have Contents: write?`);
    return { version: (await r.json()).content.sha };
  },
};

/* ---------- Google Apps Script: one Sheet tab per table ---------- */
const appsScript = {
  async call(payload) {
    const r = await fetch(process.env.APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: process.env.APPS_SCRIPT_TOKEN, ...payload }),
      redirect: 'follow',
    });
    const data = await r.json().catch(() => null);
    if (!data) throw fail(502, 'Apps Script did not return JSON. Re-check the deployment URL and access setting.');
    if (data.conflict) throw fail(409, 'The server copy has changed.');
    if (data.error) throw fail(502, `Apps Script: ${data.error}`);
    return data;
  },
  read() { return this.call({ action: 'pull' }); },
  write({ version, force, tables }, user) {
    if (!tables || !Array.isArray(tables.allocations_log)) throw fail(400, 'Expected tables.');
    return this.call({ action: 'push', version: version || null, force: !!force, tables, user: user.username });
  },
};

function pickBackend() {
  const e = process.env;
  if (e.APPS_SCRIPT_URL && e.APPS_SCRIPT_TOKEN) return ['apps_script', appsScript];
  if (e.GITHUB_TOKEN && e.GITHUB_REPO) return ['github', github];
  return [null, null];
}

export default async function handler(req, res) {
  const user = await verify(req);
  if (!user) return send(res, 401, { error: 'Please sign in again.' });
  const [name, backend] = pickBackend();
  try {
    if (req.method === 'GET') return send(res, 200, backend ? { backend: name, ...(await backend.read()) } : { backend: null });
    if (req.method !== 'PUT') return send(res, 405, { error: 'Method not allowed' });
    if (user.role === 'viewer') return send(res, 403, { error: 'Your role is read-only.' });
    if (!backend) return send(res, 503, { error: 'No storage backend is configured.' });
    return send(res, 200, await backend.write(req.body || {}, user));
  } catch (e) {
    console.error(e);
    return send(res, e.status || 500, { error: e.status ? e.message : 'Sync failed on the server.' });
  }
}
