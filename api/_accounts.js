// Accounts created in the app. Stored next to the inventory data, passwords as salted PBKDF2 hashes.
// GitHub backend: data/users.json in the private data repository. Apps Script backend: a script property.

const fail = (status, message) => Object.assign(new Error(message), { status });
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function hashPassword(password, salt = hex(crypto.getRandomValues(new Uint8Array(16)))) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 210000, salt: enc.encode(salt) }, key, 256);
  return { salt, hash: hex(bits) };
}

const useAppsScript = () => !!(process.env.APPS_SCRIPT_URL && process.env.APPS_SCRIPT_TOKEN);
export const storageReady = () => useAppsScript() || !!(process.env.GITHUB_TOKEN && process.env.GITHUB_REPO);

async function appsScript(payload) {
  const r = await fetch(process.env.APPS_SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: process.env.APPS_SCRIPT_TOKEN, ...payload }),
    redirect: 'follow',
  });
  const data = await r.json().catch(() => null);
  if (!data || data.error) throw fail(502, 'Could not reach the user list in Apps Script. Redeploy the latest Code.gs.');
  return data;
}

async function github(options = {}) {
  const { GITHUB_TOKEN, GITHUB_REPO, GITHUB_BRANCH, GITHUB_USERS_FILE } = process.env;
  const path = (GITHUB_USERS_FILE || 'data/users.json').split('/').map(encodeURIComponent).join('/');
  const query = options.method ? '' : `?ref=${encodeURIComponent(GITHUB_BRANCH || 'main')}`;
  return fetch(`https://api.github.com/repos/${GITHUB_REPO}/contents/${path}${query}`, {
    ...options,
    headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'inventory-sync' },
  });
}

/** -> { list, version } */
export async function readAccounts() {
  if (useAppsScript()) {
    const data = await appsScript({ action: 'users_get' });
    return { list: data.users || [], version: null };
  }
  const r = await github();
  if (r.status === 404) return { list: [], version: null };
  if (!r.ok) throw fail(502, `Could not read the user list from GitHub (${r.status}).`);
  const file = await r.json();
  const bytes = Uint8Array.from(atob(file.content.replace(/\s/g, '')), (c) => c.charCodeAt(0));
  return { list: JSON.parse(new TextDecoder().decode(bytes)), version: file.sha };
}

export async function writeAccounts(list, version, by) {
  if (useAppsScript()) return appsScript({ action: 'users_put', users: list });
  const content = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(list, null, 2))));
  const r = await github({
    method: 'PUT',
    body: JSON.stringify({ message: `User accounts updated by ${by}`, content, branch: process.env.GITHUB_BRANCH || 'main', ...(version ? { sha: version } : {}) }),
  });
  if (r.status === 409 || r.status === 422) throw fail(409, 'The user list changed just now. Try again.');
  if (!r.ok) throw fail(502, `Could not save the user list to GitHub (${r.status}).`);
  return null;
}
