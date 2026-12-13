'use strict';
/* Projects saved to a private GitHub repo.
 * Each project is one file, projects/<name>.cover.json, in Sgendelsman/case-cover-projects.
 * The token stays in this browser's localStorage (key ccm-github) and never goes into a project.
 * Loaded after app.js and uses its globals (doc, newDoc, syncAll, status, ...).
 */
const GH_OWNER = 'sgendelsman', GH_REPO = 'case-cover-projects', GH_KEY = 'ccm-github', GH_DIR = 'projects';
const TIMELINE_KEY = 'ht-github'; // the History timeline on the same site keeps its token here
const CUR_KEY = 'ccm-current';     // { name, sha, snap } for the project open in the editor

let gh = null;
try { gh = JSON.parse(localStorage.getItem(GH_KEY) || 'null'); } catch { gh = null; }
let current = null;
try { current = JSON.parse(localStorage.getItem(CUR_KEY) || 'null'); } catch { current = null; }
let projectList = null;   // [{ name, path, sha, size }] from the last listing
let ghBusy = false;

const $p = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ghOk = () => !!(gh && gh.token);
function ghStore() { try { gh ? localStorage.setItem(GH_KEY, JSON.stringify(gh)) : localStorage.removeItem(GH_KEY); } catch { status('This browser won’t keep the GitHub token.'); } }
function curStore() { try { current ? localStorage.setItem(CUR_KEY, JSON.stringify(current)) : localStorage.removeItem(CUR_KEY); } catch { /* ignore */ } }

// ---------- GitHub API ----------
function b64(str) {
  const by = new TextEncoder().encode(str);
  let s = '';
  for (let i = 0; i < by.length; i += 0x8000) s += String.fromCharCode.apply(null, by.subarray(i, i + 0x8000));
  return btoa(s);
}
function ghFetch(path, opts = {}) {
  return fetch('https://api.github.com' + path, {
    ...opts, cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + gh.token, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) },
  });
}
const repoPath = () => `/repos/${GH_OWNER}/${GH_REPO}`;
const filePath = name => `${repoPath()}/contents/${GH_DIR}/${encodeURIComponent(name + '.cover.json')}`;
async function ghErr(r) {
  let m = ''; try { m = (await r.json()).message || ''; } catch { /* no body */ }
  const msg = {
    401: 'GitHub didn’t accept the token. It may have expired: make a new one and connect again.',
    403: 'The token isn’t allowed to do that. It needs Contents: Read and write on case-cover-projects.',
    404: 'GitHub couldn’t find the case-cover-projects repository. Check that the token was given access to it.',
  }[r.status] || `GitHub error ${r.status}${m ? ': ' + m : ''}`;
  const e = new Error(msg); e.status = r.status; return e;
}

async function listProjects() {
  const r = await ghFetch(`${repoPath()}/contents/${GH_DIR}`);
  if (r.status === 404) { projectList = []; return projectList; } // folder appears with the first save
  if (!r.ok) throw await ghErr(r);
  projectList = (await r.json())
    .filter(f => f.type === 'file' && f.name.endsWith('.cover.json'))
    .map(f => ({ name: f.name.slice(0, -'.cover.json'.length), sha: f.sha, size: f.size }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return projectList;
}

// ---------- Unsaved-changes tracking ----------
const isDirty = () => !current || current.snap !== snapshot();
function updateBadge() {
  const dot = $p('projDot');
  if (!dot) return;
  dot.hidden = !(current && isDirty());
  $p('projName').textContent = current ? current.name : '';
}
// Re-check after every change the editor makes.
const _syncAll = syncAll;
syncAll = function () { _syncAll(); updateBadge(); };

function setCurrent(name, sha) {
  current = { name, sha, snap: snapshot() };
  curStore(); updateBadge();
}

// ---------- Actions ----------
function projectJSON() { gcImages(); return JSON.stringify(doc); }

async function saveProject(name, { overwrite = false } = {}) {
  if (!ghOk() || ghBusy) return;
  ghBusy = true; render();
  try {
    const known = (projectList || []).find(p => p.name === name);
    const body = { message: `Save ${name}`, content: b64(projectJSON()) };
    // Use the sha we loaded from, so we notice if another device changed it since.
    // If the fresh listing says the file is gone (deleted elsewhere), save it as new.
    const gone = projectList && !known;
    const sha = gone ? null : current && current.name === name ? current.sha : known && known.sha;
    if (sha) body.sha = sha;
    let r = await ghFetch(filePath(name), { method: 'PUT', body: JSON.stringify(body) });
    if ((r.status === 409 || r.status === 422) && overwrite) {
      const head = await ghFetch(filePath(name));
      if (head.ok) { body.sha = (await head.json()).sha; r = await ghFetch(filePath(name), { method: 'PUT', body: JSON.stringify(body) }); }
    }
    if (r.status === 409 || r.status === 422) { ghBusy = false; return conflict(name); }
    if (!r.ok) throw await ghErr(r);
    const j = await r.json();
    setCurrent(name, j.content.sha);
    await listProjects().catch(() => {});
    status(`Saved “${name}” to GitHub`);
  } catch (e) { status(e.message || 'Couldn’t reach GitHub. Check your connection.'); }
  finally { ghBusy = false; render(); }
}

async function loadProject(name) {
  if (!ghOk() || ghBusy) return;
  ghBusy = true; render();
  try {
    const r = await ghFetch(filePath(name), { headers: { Accept: 'application/vnd.github.raw+json' } });
    if (!r.ok) throw await ghErr(r);
    const d = JSON.parse(await r.text());
    if (!d.sides || !d.images) throw new Error('That file isn’t a cover project.');
    pushUndo();
    doc = Object.assign(newDoc(), d);
    imgCache.clear(); selectedId = null;
    const meta = (projectList || []).find(p => p.name === name);
    syncAll();
    setCurrent(name, meta ? meta.sha : null);
    closeProjects();
    status(`Opened “${name}”`);
  } catch (e) { status(e.message || 'Couldn’t reach GitHub. Check your connection.'); }
  finally { ghBusy = false; render(); }
}

async function deleteProject(name) {
  if (!ghOk() || ghBusy) return;
  ghBusy = true; render();
  try {
    const p = (projectList || []).find(x => x.name === name);
    if (!p) throw new Error('That project is already gone.');
    const r = await ghFetch(filePath(name), { method: 'DELETE', body: JSON.stringify({ message: `Delete ${name}`, sha: p.sha }) });
    if (!r.ok) throw await ghErr(r);
    if (current && current.name === name) { current = null; curStore(); updateBadge(); }
    await listProjects();
    status(`Deleted “${name}”`);
  } catch (e) { status(e.message || 'Couldn’t reach GitHub. Check your connection.'); }
  finally { ghBusy = false; render(); }
}

function newProject() {
  pushUndo();
  doc = newDoc(); imgCache.clear(); selectedId = null;
  current = null; curStore();
  syncAll(); closeProjects();
  status('Started a new project');
}

// ---------- Confirm dialogs ----------
function confirmBox({ title, text, ok, danger, onOk, alt }) {
  const box = $p('confirmSheet');
  box.querySelector('h3').textContent = title;
  box.querySelector('p').textContent = text;
  const okBtn = box.querySelector('[data-ok]'), altBtn = box.querySelector('[data-alt]');
  okBtn.textContent = ok;
  okBtn.className = danger ? 'btn-danger' : 'btn-primary';
  altBtn.hidden = !alt;
  if (alt) { altBtn.textContent = alt.label; altBtn.onclick = () => { box.classList.remove('open'); alt.onClick(); }; }
  okBtn.onclick = () => { box.classList.remove('open'); onOk(); };
  box.classList.add('open');
  okBtn.focus();
}
function guardUnsaved(next, what) {
  if (!isDirty() || !hasContent()) return next();
  confirmBox({
    title: 'Replace your current work?',
    text: current
      ? `“${current.name}” has changes that aren’t saved to GitHub. ${what} replaces them.`
      : `What’s in the editor isn’t saved to GitHub. ${what} replaces it.`,
    ok: 'Continue without saving', danger: true, onOk: next,
  });
}
const hasContent = () => doc.sides.outside.length + doc.sides.inside.length > 0;

function conflict(name) {
  confirmBox({
    title: 'GitHub has a different copy',
    text: `“${name}” was changed on GitHub since you opened it, maybe from another device. Overwrite it with what’s in the editor? GitHub keeps the old version in the repository’s history.`,
    ok: 'Overwrite', danger: true, onOk: () => saveProject(name, { overwrite: true }),
    alt: { label: 'Open the GitHub copy', onClick: () => loadProject(name) },
  });
}

// ---------- Projects window ----------
const fmtSize = n => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
const cleanName = s => s.replace(/[\\/:*?"<>|#%]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);

function timelineToken() {
  try { const t = JSON.parse(localStorage.getItem(TIMELINE_KEY) || 'null'); return t && t.token || null; } catch { return null; }
}

function render() {
  const body = $p('projBody');
  if (!body) return;
  if (!ghOk()) {
    const reuse = timelineToken();
    body.innerHTML = `
      <div class="sheet-head"><h3>Projects</h3><button class="icon-btn small" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <p class="lead">Save your covers to GitHub to open them on any computer. Paste your GitHub token to connect this browser. You only do this once per browser.</p>
      ${reuse ? `<button class="btn-primary wide" id="ghReuse">Use the token saved by the History timeline</button><p class="or">or paste one</p>` : ''}
      <form id="ghForm" method="post" action="#" novalidate>
        <input type="text" name="username" autocomplete="username" value="${GH_OWNER}" readonly tabindex="-1" aria-hidden="true" class="sr-only">
        <label class="field">Token<input type="password" id="ghToken" name="password" autocomplete="current-password" placeholder="github_pat_…"></label>
        <p class="foot">It needs Contents: Read and write on the private repo <b>${GH_OWNER}/${GH_REPO}</b>. It stays in this browser and is never saved inside a project.</p>
        <p class="err" id="ghMsg"></p>
        <div class="sheet-actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn-primary" type="submit">Connect</button></div>
      </form>`;
    const form = $p('ghForm');
    form.onsubmit = e => { e.preventDefault(); connect($p('ghToken').value.trim()); };
    if (reuse) $p('ghReuse').onclick = () => connect(reuse);
    return;
  }

  const list = projectList;
  const rows = list === null
    ? '<li class="muted">Loading…</li>'
    : list.length === 0 ? '<li class="muted">No saved projects yet.</li>'
    : list.map(p => `<li class="${current && current.name === p.name ? 'is-current' : ''}">
        <div class="pinfo"><span class="pname">${esc(p.name)}</span><span class="psize">${fmtSize(p.size)}${current && current.name === p.name ? ' · open now' : ''}</span></div>
        <button class="btn" data-load="${esc(p.name)}"${ghBusy ? ' disabled' : ''}>Open</button>
        <button class="icon-btn danger" data-del="${esc(p.name)}" title="Delete" aria-label="Delete ${esc(p.name)}"${ghBusy ? ' disabled' : ''}><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>
      </li>`).join('');

  body.innerHTML = `
    <div class="sheet-head"><h3>Projects</h3><button class="icon-btn small" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <div class="save-row">
      <input type="text" id="projSaveName" placeholder="Project name" value="${esc(current ? current.name : '')}" maxlength="80">
      <button class="btn-primary" id="projSave"${ghBusy ? ' disabled' : ''}>${ghBusy ? 'Working…' : 'Save'}</button>
    </div>
    <p class="foot">${current ? (isDirty() ? `Changes to “${esc(current.name)}” aren’t saved yet.` : `“${esc(current.name)}” is saved.`) : 'Name this project to save it.'} Type a new name to save a copy.</p>
    <div class="list-head"><span>Saved on GitHub</span><button class="link" id="projNew">New project</button></div>
    <ul class="proj-list">${rows}</ul>
    <div class="sheet-foot"><span>${GH_OWNER}/${GH_REPO}</span><button class="link" id="ghOut">Disconnect this browser</button></div>`;

  const nameIn = $p('projSaveName');
  const doSave = () => {
    const name = cleanName(nameIn.value);
    if (!name) { nameIn.focus(); status('Give the project a name first.'); return; }
    const exists = (projectList || []).some(p => p.name === name);
    if (exists && (!current || current.name !== name)) {
      confirmBox({ title: 'Replace it?', text: `A project named “${name}” already exists. Saving replaces it with what’s in the editor.`, ok: 'Replace', danger: true,
        onOk: () => saveProject(name, { overwrite: true }) });
    } else saveProject(name);
  };
  $p('projSave').onclick = doSave;
  nameIn.onkeydown = e => { if (e.key === 'Enter') doSave(); };
  $p('projNew').onclick = () => guardUnsaved(newProject, 'Starting a new project');
  $p('ghOut').onclick = () => { gh = null; ghStore(); projectList = null; render(); status('This browser is disconnected from GitHub'); };
  body.querySelectorAll('[data-load]').forEach(b => b.onclick = () => {
    const name = b.dataset.load;
    guardUnsaved(() => loadProject(name), `Opening “${name}”`);
  });
  body.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const name = b.dataset.del;
    confirmBox({ title: 'Are you sure?', text: `Delete “${name}” from GitHub? You can’t undo this here, though GitHub keeps old versions in the repository’s history.`,
      ok: 'Delete', danger: true, onOk: () => deleteProject(name) });
  });
}

async function connect(token) {
  const msg = $p('ghMsg');
  if (!token) { if (msg) msg.textContent = 'Paste your token first.'; return; }
  if (msg) msg.textContent = 'Checking…';
  const prev = gh;
  gh = { token };
  try {
    const r = await ghFetch(repoPath());
    if (!r.ok) throw await ghErr(r);
    ghStore();
    projectList = null; render();
    await listProjects(); render();
    status('Connected to GitHub');
  } catch (e) {
    gh = prev;
    if ($p('ghMsg')) $p('ghMsg').textContent = e.message || 'Couldn’t reach GitHub.';
    else status(e.message);
  }
}

async function openProjects() {
  closeMenus();
  $p('projSheet').classList.add('open');
  render();
  if (ghOk()) {
    try { await listProjects(); } catch (e) { status(e.message); projectList = projectList || []; }
    render();
  }
}
function closeProjects() { $p('projSheet').classList.remove('open'); }

// ---------- Wiring ----------
$p('btnProjects').addEventListener('click', openProjects);
$p('projSheet').addEventListener('click', e => {
  if (e.target === $p('projSheet') || e.target.closest('[data-close]')) closeProjects();
});
$p('confirmSheet').addEventListener('click', e => {
  if (e.target === $p('confirmSheet') || e.target.closest('[data-cancel]')) $p('confirmSheet').classList.remove('open');
});
// Ctrl/Cmd+S saves the open project to GitHub (or opens Projects to name it).
window.addEventListener('keydown', e => {
  if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) return;
  e.preventDefault();
  if (ghOk() && current) saveProject(current.name); else openProjects();
});
// Warn before leaving with unsaved changes to a GitHub project.
window.addEventListener('beforeunload', e => { if (current && isDirty()) { e.preventDefault(); e.returnValue = ''; } });
updateBadge();
