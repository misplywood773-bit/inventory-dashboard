/* Small DOM helpers: escaping templates, tables, modal forms, toasts. */
(function () {
  'use strict';
  const App = window.App;

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
  const raw = (s) => new Safe(String(s));
  const render = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(render).join('') : v === false || v == null ? '' : esc(v));
  /** Tagged template: every interpolated value is escaped unless it is itself html``. */
  const html = (strings, ...values) => new Safe(strings.reduce((out, s, i) => out + render(values[i - 1]) + s));

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function toast(message, kind = 'ok') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = message;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), kind === 'error' ? 7000 : 3500);
  }

  /** Searchable, paged table rendered into `host`. */
  function table(host, { columns, rows, empty = 'Nothing here yet.', search = true, filters = [], pageSize = 25, key }) {
    const memory = (table.memory = table.memory || {});
    const st = (key && memory[key]) || { q: '', page: 0, f: {} };
    if (key) memory[key] = st;
    host.innerHTML = html`
      ${search ? html`<div class="table-filters">
        <label class="filter"><span>Search</span><input type="search" placeholder="Type to search…" value="${st.q}"></label>
        ${filters.map((f) => html`<label class="filter"><span>${f.label}</span><select data-f="${f.key}"><option value="">All</option>${f.options.map((o) => html`<option ${st.f[f.key] === o ? raw('selected') : ''}>${o}</option>`)}</select></label>`)}
        <button type="button" class="reset">Reset filters</button>
      </div>` : ''}
      <div class="table-tools">
        <span class="count"></span>
        ${search ? html`<div class="export"><button type="button" data-x="xlsx">📊 Export in Excel</button><button type="button" data-x="csv">📄 Export in CSV</button></div>` : ''}
      </div>
      <div class="table-scroll"><table><thead><tr>${columns.map((c) => html`<th class="${c.num ? 'num' : ''}">${c.label}</th>`)}</tr></thead><tbody></tbody></table></div>
      <div class="pager"></div>`.toString();

    const body = $('tbody', host);
    let found = rows;
    const draw = () => {
      const terms = st.q.toLowerCase().split(/\s+/).filter(Boolean);
      found = rows.filter((r) => {
        if (filters.some((f) => st.f[f.key] && String(r[f.key]) !== st.f[f.key])) return false;
        const hay = Object.values(r).filter((v) => typeof v !== 'object').join(' ').toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
      const pages = Math.max(1, Math.ceil(found.length / pageSize));
      st.page = Math.min(st.page, pages - 1);
      const slice = found.slice(st.page * pageSize, (st.page + 1) * pageSize);
      body.innerHTML = slice.length
        ? slice.map((r) => `<tr>${columns.map((c) => `<td data-label="${esc(c.label)}" class="${c.num ? 'num' : ''}">${render(c.render ? c.render(r) : r[c.key])}</td>`).join('')}</tr>`).join('')
        : `<tr class="empty"><td colspan="${columns.length}">${esc(rows.length ? 'No matching records.' : empty)}</td></tr>`;
      $('.count', host).textContent = `${found.length} of ${rows.length}`;
      $('.pager', host).innerHTML = pages > 1 ? `<button data-p="-1" ${st.page ? '' : 'disabled'}>Previous</button><span>Page ${st.page + 1} of ${pages}</span><button data-p="1" ${st.page < pages - 1 ? '' : 'disabled'}>Next</button>` : '';
    };
    const s = $('input[type=search]', host);
    if (s) s.addEventListener('input', () => { st.q = s.value; st.page = 0; draw(); });
    $$('select[data-f]', host).forEach((sel) => sel.addEventListener('change', () => { st.f[sel.dataset.f] = sel.value; st.page = 0; draw(); }));
    $('.pager', host).addEventListener('click', (e) => { if (e.target.dataset.p) { st.page += Number(e.target.dataset.p); draw(); } });
    const reset = $('.reset', host);
    if (reset) reset.addEventListener('click', () => {
      Object.assign(st, { q: '', page: 0, f: {} });
      s.value = '';
      $$('select[data-f]', host).forEach((sel) => { sel.value = ''; });
      draw();
    });
    $$('[data-x]', host).forEach((b) => b.addEventListener('click', () => {
      const title = ($('h2', host.closest('section') || host) || $('#main h1') || {}).textContent || 'table';
      try { exportRows(b.dataset.x, title, columns.filter((c) => c.label), found); } catch (e) { toast(e.message, 'error'); }
    }));
    draw();
  }

  /** Download the filtered rows (all pages) exactly as the table shows them. */
  function exportRows(kind, title, columns, rows) {
    const plain = (c, r) => {
      if (!c.render) return r[c.key] == null ? '' : r[c.key];
      const t = document.createElement('template');
      t.innerHTML = render(c.render(r));
      return t.content.textContent.trim();
    };
    const data = [columns.map((c) => c.label), ...rows.map((r) => columns.map((c) => plain(c, r)))];
    const name = `${title.replace(/[^A-Za-z0-9]+/g, '_')}_${App.store.helpers.today()}.${kind}`;
    if (kind === 'xlsx') {
      if (!window.XLSX) throw new Error('The Excel library did not load. Reload the page.');
      const wb = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.aoa_to_sheet(data), 'Data');
      window.XLSX.writeFile(wb, name);
      return;
    }
    // A leading = + - @ would run as a formula when the CSV is opened in Excel.
    const cell = (v) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + data.map((row) => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function modal(title, content) {
    const dlg = $('#modal');
    dlg.innerHTML = html`<div class="modal-head"><h2>${title}</h2><button type="button" class="icon" data-close aria-label="Close">✕</button></div><div class="modal-body">${content}</div>`.toString();
    $('[data-close]', dlg).addEventListener('click', () => dlg.close());
    if (!dlg.open) dlg.showModal();
    return dlg;
  }

  function field(f) {
    const common = raw(`name="${esc(f.name)}" id="f-${esc(f.name)}" ${f.required ? 'required' : ''}`);
    let control;
    if (f.type === 'select') control = html`<select ${common}>${f.options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return html`<option value="${v}" ${v === f.value ? raw('selected') : ''}>${l}</option>`; })}</select>`;
    else if (f.type === 'textarea') control = html`<textarea ${common} rows="${f.rows || 3}" placeholder="${f.placeholder || ''}">${f.value || ''}</textarea>`;
    else if (f.type === 'checks') control = html`<div class="checks"><input type="search" class="checks-filter" placeholder="Filter…" aria-label="Filter ${f.label}">${f.options.length ? f.options.map(([v, l]) => html`<label><input type="checkbox" name="${f.name}" value="${v}"> <span>${l}</span></label>`) : html`<p class="muted">${f.emptyText || 'Nothing in stock.'}</p>`}</div>`;
    else if (f.type === 'checkbox') return html`<label class="check"><input type="checkbox" ${common} ${f.value ? raw('checked') : ''}> ${f.label}</label>`;
    else control = html`<input type="${f.type || 'text'}" ${common} value="${f.value == null ? '' : f.value}" placeholder="${f.placeholder || ''}" ${f.list ? raw(`list="dl-${esc(f.name)}" autocomplete="off"`) : ''} ${f.min != null ? raw(`min="${Number(f.min)}"`) : ''}>${f.list ? html`<datalist id="dl-${f.name}">${f.list.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</datalist>` : ''}`;
    const tag = f.type === 'checks' ? 'div' : 'label';
    return html`<${raw(tag)} class="field ${f.wide ? 'wide' : ''}"><span>${f.label}${f.required ? ' *' : ''}</span>${control}${f.hint ? html`<small>${f.hint}</small>` : ''}</${raw(tag)}>`;
  }

  /** Modal form. onSubmit(values) may throw; the message is shown in the form. */
  function form({ title, fields, submit = 'Save', onSubmit, onReady, intro }) {
    const dlg = modal(title, html`${intro ? html`<p class="muted">${intro}</p>` : ''}<form novalidate><div class="form-grid">${fields.map(field)}</div><p class="form-error" role="alert"></p><div class="actions"><button type="button" data-cancel>Cancel</button><button type="submit" class="primary">${submit}</button></div></form>`);
    const el = $('form', dlg);
    $('[data-cancel]', el).addEventListener('click', () => dlg.close());
    $$('.checks-filter', el).forEach((i) => i.addEventListener('input', () => {
      const q = i.value.toLowerCase();
      $$('label', i.parentElement).forEach((l) => { l.hidden = !l.textContent.toLowerCase().includes(q); });
    }));
    el.addEventListener('submit', async (e) => {
      e.preventDefault();
      const values = {};
      for (const f of fields) {
        if (f.type === 'checks') values[f.name] = $$(`input[name="${f.name}"]:checked`, el).map((x) => x.value);
        else if (f.type === 'checkbox') values[f.name] = el.elements.namedItem(f.name).checked;
        else values[f.name] = el.elements.namedItem(f.name).value;
      }
      const btn = $('[type=submit]', el);
      btn.disabled = true;
      try {
        const missing = fields.find((f) => f.required && !String(values[f.name]).trim());
        if (missing) throw new Error(`${missing.label} is required.`);
        const message = await onSubmit(values);
        dlg.close();
        if (message) toast(message);
      } catch (err) {
        $('.form-error', el).textContent = err.message;
      } finally {
        btn.disabled = false;
      }
    });
    if (onReady) onReady(el);
    const first = $('input, select, textarea', el);
    if (first) first.focus();
    return el;
  }

  App.ui = { esc, html, raw, $, $$, toast, table, modal, form };
})();
