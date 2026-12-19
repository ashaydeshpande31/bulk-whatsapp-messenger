import { api, ApiError, banner, btn, bytes, chatBubble, clear, confirmDialog, countUp, debounce, dur, fail, field, fmtNum, h, ico, modal, store, toast } from '../js/core.js';

const fresh = () => ({
  step: 1, source: null, file: null, imp: null, mapping: { phone: null, name: null, fields: [] }, country: '', tagsText: '', updateExisting: true,
  preview: null, committed: null, audience: null, audienceLabel: '', pickedTags: [],
  body: '', variations: [], attachment: null, appendFooter: true,
  name: '', when: 'now', scheduledAt: '', delayMin: '', delayMax: '', dailyCap: '', consent: false,
});
let W = fresh();

const STEPS = ['Contacts', 'Check numbers', 'Message', 'Review & send'];

export default async function wizard(root, { navigate }) {
  const settings = store.status?.settings ?? (await api('/settings'));
  if (!W.country) W.country = settings.defaultCountry;
  if (W.step === 1 && !W.name) W.appendFooter = settings.appendFooter;
  const shell = h('div');
  root.append(shell);
  let alive = true;

  const go = (n) => { W.step = n; draw(); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  function stepper() {
    const bar = h('ol', { class: 'v0-steps', 'aria-label': 'Campaign steps' });
    STEPS.forEach((label, i) => {
      const n = i + 1;
      const done = W.step > n;
      const active = W.step === n;
      const item = h('li', { class: `${done ? 'done' : ''} ${active ? 'on' : ''}`, 'aria-current': active ? 'step' : undefined },
        h('span', { class: 'sbar' }, h('i')),
        h('span', { class: 'srow' }, h('span', { class: 'sdot' }, done ? ico('check') : String(n)), h('span', { class: 'slbl' }, label)));
      if (done && (n !== 2 || W.imp)) { item.style.cursor = 'pointer'; item.addEventListener('click', () => go(n)); }
      bar.append(item);
    });
    return bar;
  }

  function draw() {
    if (!alive) return;
    // File-based steps need an import; saved-contact audiences skip step 2.
    if (W.step === 2 && !W.imp) W.step = 1;
    const view = [W.step === 1 ? step1 : W.step === 2 ? step2 : W.step === 3 ? step3 : step4][0]();
    clear(shell).append(h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'New campaign'), h('p', null, 'Upload a list, write your message, send it to everyone. No saving numbers one by one.'))), stepper(), view);
  }

  /* ------------------------------------------------------------ step 1 */
  function step1() {
    const input = h('input', { type: 'file', accept: '.csv,.tsv,.txt,.xlsx,.xls,.xlsm,.ods,.pdf,.png,.jpg,.jpeg,.bmp', class: 'hidden' });
    const zone = h('div', { class: 'dropzone', tabindex: '0', role: 'button', 'aria-label': 'Upload a contact file' },
      h('div', { class: 'up' }, ico('upload')),
      h('h3', null, 'Drop your contact list here'),
      h('p', { class: 'muted' }, 'or click to choose a file. We find the phone numbers and clean them for you.'),
      h('p', { class: 'faint' }, 'Works with: CSV, Excel, a PDF, or a photo / screenshot of a list (.png .jpg)'), input);
    const idle = [...zone.childNodes];
    const upload = async (file, sheet) => {
      if (!file) return;
      zone.classList.add('drag');
      const reading = /\.(pdf|png|jpe?g|bmp)$/i.test(file.name);
      if (reading) { clear(zone).append(h('div', { class: 'up' }, ico('eye')), h('h3', null, 'Reading your file…'), h('p', { class: 'muted' }, 'Finding the names and numbers. The first picture can take up to half a minute.')); }
      try {
        const form = new FormData();
        form.append('file', file);
        form.append('defaultCountry', W.country);
        if (sheet) form.append('sheet', sheet);
        const imp = await api('/imports', { method: 'POST', form });
        W.file = file; W.imp = imp; W.source = 'file'; W.preview = null; W.committed = null; W.audience = null;
        W.mapping = { phone: imp.suggestedMapping.phone, name: imp.suggestedMapping.name, fields: imp.headers.filter((c) => c !== imp.suggestedMapping.phone && c !== imp.suggestedMapping.name) };
        go(2);
      } catch (e) { fail(e); } finally { zone.classList.remove('drag'); if (reading) { clear(zone).append(...idle); } input.value = ''; }
    };
    zone.addEventListener('click', () => input.click());
    zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    input.addEventListener('change', () => upload(input.files[0]));
    ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('drag'); }));
    zone.addEventListener('drop', (e) => upload(e.dataTransfer.files[0]));

    /* Type or paste numbers by hand: handy for a first test with your own number. */
    const typed = h('textarea', { rows: '5', placeholder: 'Aarav Sharma, +91 98765 43210\nDiya Patel, +91 91234 56789\nKabir Singh, +91 90000 11223', 'aria-label': 'Type or paste phone numbers', style: 'width:100%;font-family:inherit' });
    const typedCard = h('div', { class: 'card', style: 'margin-top:16px' },
      h('h3', null, ico('list'), 'Or type the numbers yourself ', h('small', null, 'best for a small test')),
      h('p', { class: 'muted' }, 'One person per line, as name, number (the name is optional). Tip: put your own number first to test. We check them in the next step before anything is sent.'),
      typed,
      h('div', { class: 'row', style: 'margin-top:10px' }, btn('Use these numbers', { cls: 'primary', onClick: () => {
        const lines = typed.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (!lines.length) return toast('Type at least one number first', 'warn');
        const q = (v) => `"${v.replace(/"/g, '""')}"`;
        const rows = lines.map((l) => {
          const m = l.match(/^(.*?)[\s,;:\-|]*(\+?\d[\d\s().-]{6,}\d)\s*$/);
          return m ? `${q(m[1].trim())},${q(m[2].trim())}` : `${q('')},${q(l)}`;
        });
        upload(new File([`Name,Phone\n${rows.join('\n')}\n`], 'typed-numbers.csv', { type: 'text/csv' }));
      } })));

    const saved = h('div', { class: 'grid g2', style: 'margin-top:16px' },
      h('div', { class: 'card hover choice', onClick: async () => {
        try {
          const st = await api('/contacts/stats');
          if (!st.active) return toast('You have no active contacts yet. Upload a file first.', 'warn');
          W.source = 'all'; W.imp = null; W.audience = { all: true }; W.audienceLabel = `All ${fmtNum(st.active)} active contacts`;
          go(3);
        } catch (e) { fail(e); }
      } }, h('div', { class: 'ico' }, ico('users')), h('div', null, h('b', null, 'Use all my saved contacts'), h('div', { class: 'muted' }, 'People you imported before. Opted-out people are skipped automatically.'))),
      h('div', { class: 'card hover choice', onClick: pickTags }, h('div', { class: 'ico' }, ico('list')), h('div', null, h('b', null, 'Pick contacts by tag'), h('div', { class: 'muted' }, 'Send only to a group, like "class-a" or "volunteers".'))));
    return h('div', null, zone, typedCard, saved);
  }

  async function pickTags() {
    let tags = [];
    try { tags = await api('/contacts/tags'); } catch (e) { return fail(e); }
    if (!tags.length) return toast('No tags yet. Add tags when you import a file or edit contacts.', 'warn');
    const chosen = new Set(W.pickedTags);
    const wrap = h('div', { class: 'chips' });
    const paint = () => { clear(wrap).append(...tags.map((t) => h('span', { class: `chip ${chosen.has(t.tag) ? 'static' : ''}`, style: chosen.has(t.tag) ? 'border-color:var(--green);color:var(--green)' : '', onClick: () => { chosen.has(t.tag) ? chosen.delete(t.tag) : chosen.add(t.tag); paint(); } }, `${t.tag} (${t.count})`))); };
    paint();
    modal({ title: 'Choose tags', body: h('div', null, h('p', { class: 'muted' }, 'Contacts with any of these tags will receive the message.'), wrap), actions: [
      { label: 'Cancel' },
      { label: 'Continue', cls: 'primary', onClick: () => {
        if (!chosen.size) { toast('Pick at least one tag', 'warn'); return false; }
        W.pickedTags = [...chosen]; W.source = 'tags'; W.imp = null; W.audience = { tags: W.pickedTags }; W.audienceLabel = `Tags: ${W.pickedTags.join(', ')}`;
        go(3); return true;
      } }] });
  }

  /* ------------------------------------------------------------ step 2 */
  function step2() {
    const imp = W.imp;
    const out = h('div', { class: 'col' });
    const results = h('div');
    const mappingBody = () => ({ phone: W.mapping.phone, name: W.mapping.name || null, fields: W.mapping.fields });

    const sel = (value, options, onChange, blank) => {
      const s = h('select', null, blank ? h('option', { value: '' }, blank) : null, ...options.map((o) => h('option', { value: o, selected: o === value }, o)));
      s.addEventListener('change', () => onChange(s.value));
      return s;
    };

    const refresh = debounce(async () => {
      if (!W.mapping.phone) { clear(results).append(banner('warn', 'Choose the phone number column', 'Pick the column that holds the numbers.')); return; }
      try {
        const p = await api(`/imports/${imp.id}/preview`, { method: 'POST', body: { mapping: mappingBody(), defaultCountry: W.country } });
        if (!alive || W.step !== 2) return;
        W.preview = p;
        review?.markBad(new Set(p.invalidSamples.map((r) => r.row)));
        paintResults();
      } catch (e) { clear(results).append(banner('bad', 'Could not check the file', e.message)); }
    }, 250);

    /* After reading a picture or PDF, let the person fix mistakes before anything is imported. */
    function reviewCard() {
      const wrap = h('div', { class: 'table-wrap', style: 'max-height:440px;overflow:auto' }, h('div', { class: 'empty' }, 'Loading…'));
      const unsure = new Set(imp.uncertain ?? []);
      let bad = new Set();
      const inputs = new Map();
      const save = debounce(async (r, key, value) => {
        try { await api(`/imports/${imp.id}/rows`, { method: 'PATCH', body: { edits: [{ r, values: { [key]: value } }] } }); refresh(); } catch (e) { fail(e); }
      }, 600);
      api(`/imports/${imp.id}/rows`).then((rows) => {
        const cols = imp.headers;
        const trs = rows.map((row) => {
          const tr = h('tr', { class: unsure.has(row.r) ? 'unsure' : '' });
          const cells = cols.map((c) => {
            const i = h('input', { type: 'text', class: 'cell-in pii', value: row.values[c] ?? '', 'aria-label': `${c}, row ${row.r}` });
            i.addEventListener('input', () => save(row.r, c, i.value));
            inputs.set(`${row.r}:${c}`, i);
            return h('td', null, i);
          });
          tr.append(h('td', { class: 'faint' }, unsure.has(row.r) ? h('span', { class: 'badge skipped', title: 'The readings disagreed about this row' }, 'check') : ''), ...cells,
            h('td', null, btn('', { icon: 'x', cls: 'sm ghost danger', title: 'Remove this row', onClick: async () => { try { await api(`/imports/${imp.id}/rows`, { method: 'PATCH', body: { remove: [row.r] } }); tr.remove(); refresh(); } catch (e) { fail(e); } } })));
          return tr;
        });
        clear(wrap).append(h('table', null, h('thead', null, h('tr', null, h('th', null, ''), ...cols.map((c) => h('th', null, c)), h('th', null, ''))), h('tbody', null, ...trs)));
        card.applyBad?.();
      }).catch((e) => clear(wrap).append(banner('bad', null, e.message)));
      const card = h('div', { class: 'card' }, h('h3', null, ico('eye'), 'Check what was read ', h('small', null, 'fix any mistake right here, rows marked "check" are the least certain')), wrap);
      const apply = () => { for (const [k, i] of inputs) i.classList.toggle('bad', bad.has(Number(k.split(':')[0])) && k.endsWith(`:${W.mapping.phone}`)); };
      card.markBad = (set) => { bad = set; apply(); };
      card.applyBad = apply;
      return card;
    }
    const review = imp.source && imp.source !== 'file' ? reviewCard() : null;

    const tabState = { t: 'valid' };
    function paintResults() {
      const p = W.preview;
      const tile = (cls, n, l) => { const num = h('div', { class: 'n' }, '0'); queueMicrotask(() => countUp(num, n, { ms: 700 })); return h('div', { class: `tile ${cls}` }, num, h('div', { class: 'l' }, l)); };
      const tiles = h('div', { class: 'stat-tiles' }, tile('b', p.totalRows, 'Rows in file'), tile('g', p.valid, 'Good numbers'), tile('r', p.invalid, 'Invalid'), tile('a', p.duplicatesInFile, 'Duplicates'));
      const rowsFor = () => {
        if (tabState.t === 'valid') return p.validSamples.map((r) => h('tr', null, h('td', null, r.row), h('td', { class: 'pii' }, r.name || '—'), h('td', { class: 'mono pii' }, '+' + r.phone), h('td', null, h('span', { class: 'badge valid' }, r.isNew ? 'new' : 'already saved'))));
        if (tabState.t === 'invalid') return p.invalidSamples.map((r) => h('tr', null, h('td', null, r.row), h('td', { class: 'pii' }, r.name || '—'), h('td', { class: 'mono pii' }, String(r.phone ?? '')), h('td', null, h('span', { class: 'badge invalid' }, r.problem ?? 'invalid'))));
        return p.duplicateSamples.map((r) => h('tr', null, h('td', null, r.row), h('td', { class: 'pii' }, r.name || '—'), h('td', { class: 'mono pii' }, '+' + (r.phone ?? '')), h('td', null, h('span', { class: 'badge skipped' }, 'repeated in file'))));
      };
      const list = h('div', { class: 'table-wrap', style: 'max-height:300px;overflow:auto' });
      const tabs = h('div', { class: 'tabs', style: 'margin:14px 0 10px' });
      const paintTabs = () => {
        clear(tabs).append(...[['valid', 'Good', p.valid], ['invalid', 'Invalid', p.invalid], ['dups', 'Duplicates', p.duplicatesInFile]].map(([k, l, n]) => h('button', { type: 'button', class: `tab ${tabState.t === k ? 'on' : ''}`, onClick: () => { tabState.t = k; paintTabs(); paintList(); } }, l, h('span', { class: 'n' }, n))));
      };
      const paintList = () => {
        const rows = rowsFor();
        clear(list).append(rows.length ? h('table', null, h('thead', null, h('tr', null, h('th', null, 'Row'), h('th', null, 'Name'), h('th', null, 'Number'), h('th', null, 'Status'))), h('tbody', null, ...rows)) : h('div', { class: 'empty' }, 'Nothing here. 👍'));
      };
      paintTabs(); paintList();
      const notes = [];
      if (p.existingContacts) notes.push(`${fmtNum(p.existingContacts)} are already in your contacts and will be updated.`);
      if (p.optedOutExisting) notes.push(`${fmtNum(p.optedOutExisting)} of them opted out earlier and will never be messaged.`);
      clear(results).append(
        tiles, tabs, list,
        h('div', { class: 'row between wrap', style: 'margin-top:10px' },
          h('small', { class: 'muted' }, notes.join(' ')),
          p.invalid + p.duplicatesInFile ? btn('Download problem rows', { icon: 'download', cls: 'sm', onClick: () => import('../js/core.js').then((m) => m.download(`/imports/${imp.id}/problems.csv`)) }) : null));
      nextBtn.disabled = !p.valid;
      nextBtn.lastElementChild.textContent = p.valid ? `Import ${fmtNum(p.valid)} contacts and continue` : 'No valid numbers';
    }

    // mapping card
    const phoneSel = sel(W.mapping.phone, imp.headers, (v) => { W.mapping.phone = v; W.mapping.fields = W.mapping.fields.filter((f) => f !== v); refresh(); }, 'Choose…');
    const nameSel = sel(W.mapping.name ?? '', imp.headers, (v) => { W.mapping.name = v || null; W.mapping.fields = W.mapping.fields.filter((f) => f !== v); drawFields(); refresh(); }, 'No name column');
    const country = h('input', { type: 'text', maxlength: '2', value: W.country, style: 'text-transform:uppercase' });
    country.addEventListener('input', () => { if (country.value.length === 2) { W.country = country.value.toUpperCase(); refresh(); } });
    const tagsIn = h('input', { type: 'text', value: W.tagsText, placeholder: 'e.g. class-a, volunteers' });
    tagsIn.addEventListener('input', () => { W.tagsText = tagsIn.value; });
    const fieldsBox = h('div', { class: 'chips' });
    const drawFields = () => {
      const cols = imp.headers.filter((c) => c !== W.mapping.phone && c !== W.mapping.name);
      clear(fieldsBox).append(...cols.map((c) => {
        const on = W.mapping.fields.includes(c);
        return h('span', { class: `chip ${on ? 'static' : ''}`, style: on ? 'border-color:var(--green);color:var(--green)' : '', title: 'Use this column as a {placeholder}', onClick: () => { on ? W.mapping.fields = W.mapping.fields.filter((f) => f !== c) : W.mapping.fields.push(c); drawFields(); refresh(); } }, `${on ? '✓ ' : ''}${c}`);
      }));
      if (!cols.length) fieldsBox.append(h('span', { class: 'muted' }, 'No other columns'));
    };
    drawFields();

    const sheetSel = imp.sheets && imp.sheets.length > 1
      ? field('Sheet', sel(imp.sheet, imp.sheets, async (v) => { await (async () => { try { const f = new FormData(); f.append('file', W.file); f.append('defaultCountry', W.country); f.append('sheet', v); const n = await api('/imports', { method: 'POST', form: f }); W.imp = n; W.mapping = { phone: n.suggestedMapping.phone, name: n.suggestedMapping.name, fields: n.headers.filter((c) => c !== n.suggestedMapping.phone && c !== n.suggestedMapping.name) }; draw(); } catch (e) { fail(e); } })(); }))
      : null;

    const nextBtn = btn('Checking…', { icon: 'check', cls: 'primary lg', disabled: true, onClick: async () => {
      try {
        const tags = W.tagsText.split(',').map((t) => t.trim()).filter(Boolean);
        const res = await api(`/imports/${imp.id}/commit`, { method: 'POST', body: { mapping: mappingBody(), defaultCountry: W.country, tags, updateExisting: W.updateExisting } });
        W.committed = res; W.audience = { importId: imp.id }; W.audienceLabel = `${fmtNum(res.valid)} contacts from ${imp.filename}`;
        toast(`${fmtNum(res.created)} new and ${fmtNum(res.updated)} updated contacts saved`);
        go(3);
      } catch (e) { fail(e); }
    } });

    const sampleKeys = imp.headers.slice(0, 8);
    out.append(
      h('div', { class: 'card' },
        imp.notice ? h('div', { style: 'margin-bottom:14px' }, banner('warn', 'Check these numbers', imp.notice)) : null,
        h('div', { class: 'row between wrap' }, h('h3', { style: 'margin:0' }, ico('doc'), imp.filename, h('small', null, ` ${fmtNum(imp.rowCount)} rows`)), btn('Choose another file', { cls: 'sm', onClick: () => go(1) })),
        h('div', { class: 'sp' }),
        h('div', { class: 'form-grid' },
          field('Phone number column', phoneSel, 'We guessed this one for you.'),
          field('Name column', nameSel, 'Used for {name}.'),
          field('Country for numbers without a code', country, 'Two letters, like IN or US.'),
          field('Tags for these contacts (optional)', tagsIn, 'Comma separated. Handy for sending to groups later.'),
          sheetSel),
        h('div', { class: 'sp' }),
        h('div', { class: 'field' }, h('span', null, 'Extra columns you can use as {placeholders}'), fieldsBox),
        h('div', { class: 'sp' }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: W.updateExisting, onChange: (e) => { W.updateExisting = e.target.checked; } }), h('span', null, 'Update the details of people I already have'))),
      review ?? h('div', { class: 'card' }, h('h3', null, 'First rows of your file'),
        h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, ...sampleKeys.map((k) => h('th', null, k)))), h('tbody', null, ...imp.sample.slice(0, 5).map((r) => h('tr', null, ...sampleKeys.map((k) => h('td', { class: 'ellipsis', style: 'max-width:180px' }, String(r[k] ?? ''))))))))),
      h('div', { class: 'card' }, h('h3', null, ico('shield'), 'Number check'), results),
      h('div', { class: 'wiz-foot' }, btn('Back', { onClick: () => go(1) }), nextBtn));
    refresh();
    return out;
  }

  /* ------------------------------------------------------------ step 3 */
  function step3() {
    const out = h('div', { class: 'compose-grid' });
    let avail = ['name', 'first_name', 'last_name', 'phone', ...(W.imp ? W.mapping.fields : [])];
    let idx = 0;
    let prev = null;

    const ta = h('textarea', { rows: '8', placeholder: 'Hi {name}, your certificate is ready! 🎉', maxlength: '4096' });
    ta.value = W.body;
    const chips = h('div', { class: 'chips' });
    const insert = (txt) => {
      const s = ta.selectionStart ?? ta.value.length;
      ta.setRangeText(txt, s, ta.selectionEnd ?? s, 'end');
      ta.focus(); ta.dispatchEvent(new Event('input'));
    };
    const drawChips = () => clear(chips).append(...[...new Set(avail)].map((f) => h('span', { class: 'chip', title: 'Click to insert', onClick: () => insert(`{${f}}`) }, `{${f}}`)),
      h('span', { class: 'chip', style: 'color:var(--blue)', title: 'Randomly picks one option for each person', onClick: () => insert('{{Hi|Hello|Hey}}') }, '{{a|b}}'));
    drawChips();

    const varBox = h('div', { class: 'col' });
    const drawVars = () => {
      clear(varBox).append(...W.variations.map((v, i) => {
        const t = h('textarea', { rows: '3', placeholder: 'Another way to say it…' }); t.value = v;
        t.addEventListener('input', () => { W.variations[i] = t.value; schedule(); });
        return h('div', { class: 'row', style: 'align-items:flex-start' }, h('div', { class: 'grow' }, t), btn('', { icon: 'trash', cls: 'sm danger', title: 'Remove', onClick: () => { W.variations.splice(i, 1); drawVars(); schedule(); } }));
      }));
    };
    drawVars();

    const attBox = h('div');
    const drawAtt = () => {
      const fileIn = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf', class: 'hidden' });
      fileIn.addEventListener('change', async () => {
        const f = fileIn.files[0]; if (!f) return;
        try { const form = new FormData(); form.append('file', f); W.attachment = await api('/attachments', { method: 'POST', form }); drawAtt(); schedule(); } catch (e) { fail(e); }
      });
      clear(attBox).append(W.attachment
        ? h('span', { class: 'chip static' }, ico('doc'), `${W.attachment.filename} · ${bytes(W.attachment.size)}`, h('span', { class: 'x', onClick: () => { W.attachment = null; drawAtt(); schedule(); } }, '✕'))
        : btn('Attach an image or PDF', { icon: 'upload', onClick: () => fileIn.click() }), fileIn);
    };
    drawAtt();

    const tplSel = h('select', null, h('option', { value: '' }, 'Start from a saved template…'));
    api('/templates').then((list) => {
      for (const t of list) tplSel.append(h('option', { value: t.id }, t.name));
      tplSel.addEventListener('change', () => {
        const t = list.find((x) => String(x.id) === tplSel.value); if (!t) return;
        ta.value = t.body; W.body = t.body; W.variations = [...t.variations]; drawVars(); schedule();
      });
    }).catch(() => {});

    const footerChk = h('input', { type: 'checkbox', checked: W.appendFooter });
    footerChk.addEventListener('change', () => { W.appendFooter = footerChk.checked; schedule(); });

    const phoneBody = h('div', { class: 'phone-body' });
    const phoneName = h('b', null, 'Preview');
    const meta = h('div', { class: 'col', style: 'gap:8px;margin-top:14px' });
    const navTxt = h('span');
    const prevBtn = btn('', { icon: 'x', cls: 'sm' });
    prevBtn.replaceChildren(h('span', null, '‹ Prev'));
    const nextP = btn('Next ›', { cls: 'sm' });
    prevBtn.addEventListener('click', () => { if (prev) { idx = (idx + prev.samples.length - 1) % prev.samples.length; paintPhone(); } });
    nextP.addEventListener('click', () => { if (prev) { idx = (idx + 1) % prev.samples.length; paintPhone(); } });

    function paintPhone() {
      clear(phoneBody);
      if (!prev || !prev.samples.length) { clear(phoneBody).append(h('div', { class: 'muted', style: 'text-align:center;align-self:center;padding:30px 12px' }, 'Type your message and a live preview appears here.')); return; }
      const s = prev.samples[idx % prev.samples.length];
      phoneName.textContent = s.name;
      if (W.attachment) phoneBody.append(h('div', { class: 'bubble', style: 'padding-bottom:8px' }, h('div', { class: 'att' }, `📎 ${W.attachment.filename}`)));
      phoneBody.append(chatBubble(s.text, 'now ✓✓'));
      navTxt.textContent = `${(idx % prev.samples.length) + 1} of ${prev.samples.length}`;
      if (s.status !== 'pending') phoneBody.append(h('div', { class: 'badge skipped', style: 'align-self:center' }, s.reason === 'opted_out' ? 'This person opted out' : s.reason?.startsWith('missing_field') ? 'Skipped: missing data' : s.reason ?? s.status));
    }
    function paintMeta() {
      clear(meta);
      if (!prev) return;
      const w = prev.warnings;
      meta.append(h('div', { class: 'row between' }, h('span', { class: 'muted' }, 'Will send to'), h('b', null, `${fmtNum(prev.willSend)} of ${fmtNum(prev.audienceSize)}`)),
        h('div', { class: 'row between' }, h('span', { class: 'muted' }, 'Message length'), h('b', null, `${prev.samples[0]?.length ?? 0} characters`)),
        h('div', { class: 'row between' }, h('span', { class: 'muted' }, 'Takes about'), h('b', null, `${dur(prev.estimate.minutes * 60)}${prev.estimate.daysAtDailyCap > 1 ? ` · ${prev.estimate.daysAtDailyCap} days at ${prev.estimate.dailyCap}/day` : ''}`)));
      if (w.unknownPlaceholders.length) meta.append(banner('bad', 'Unknown placeholder', `${w.unknownPlaceholders.map((u) => `{${u}}`).join(', ')} is not a column in your list.`));
      if (w.skippedMissingField) meta.append(banner('warn', null, `${fmtNum(w.skippedMissingField)} people will be skipped because a value is missing. Use {name|there} to give a fallback.`));
      if (w.skippedOptedOut) meta.append(banner('info', null, `${fmtNum(w.skippedOptedOut)} people opted out and will be skipped.`));
    }
    let seq = 0;
    const run = async () => {
      if (!alive || W.step !== 3) return;
      const mine = ++seq;
      if (!W.body.trim()) { prev = null; paintPhone(); paintMeta(); return; }
      try {
        const r = await api('/campaigns/preview', { method: 'POST', body: { body: W.body, variations: W.variations.filter((v) => v.trim()), audience: W.audience ?? undefined, appendFooter: W.appendFooter, sampleSize: 8 } });
        if (mine !== seq) return;
        prev = r; avail = [...new Set([...r.warnings.availablePlaceholders])]; drawChips(); paintPhone(); paintMeta();
      } catch (e) { if (mine === seq) { clear(meta).append(banner('bad', null, e.message)); } }
    };
    const schedule = debounce(run, 300);
    ta.addEventListener('input', () => { W.body = ta.value; count.textContent = `${ta.value.length} / 4096`; schedule(); });
    const count = h('small', { class: 'faint' }, `${ta.value.length} / 4096`);

    const left = h('div', { class: 'col' },
      h('div', { class: 'card' },
        h('h3', null, ico('doc'), 'Your message ', h('small', null, W.audienceLabel)),
        tplSel, h('div', { class: 'sp' }), ta, h('div', { class: 'row between' }, count, btn('Save as template', { cls: 'sm', icon: 'doc', onClick: saveTpl })),
        h('div', { class: 'field', style: 'margin-top:8px' }, h('span', null, 'Click to add a personal detail'), chips)),
      h('div', { class: 'card' }, h('h3', null, 'Variations ', h('small', null, 'optional. Each person gets one at random, so messages are not all identical.')), varBox,
        btn('Add a variation', { icon: 'plus', cls: 'sm', disabled: W.variations.length >= 10, onClick: (e, b) => { W.variations.push(''); drawVars(); if (W.variations.length >= 10) b.disabled = true; } })),
      h('div', { class: 'card' }, h('h3', null, 'Attachment ', h('small', null, 'optional · image or PDF')), attBox,
        h('div', { class: 'sp' }),
        h('label', { class: 'check' }, footerChk, h('span', null, `Add "${settings.optOutFooter}" at the end (recommended)`))),
      h('div', { class: 'wiz-foot' }, btn('Back', { onClick: () => go(W.imp ? 2 : 1) }),
        btn('Review and send', { icon: 'check', cls: 'primary lg', onClick: () => { if (!W.body.trim()) return toast('Write your message first', 'warn'); if (prev?.warnings.unknownPlaceholders.length) return toast('Fix the unknown placeholder first', 'warn'); go(4); } })));

    const right = h('div', { class: 'sticky' },
      h('div', { class: 'phone' }, h('div', { class: 'phone-screen' }, h('div', { class: 'phone-bar' }, h('div', { class: 'avatar' }, '👤'), phoneName), phoneBody)),
      h('div', { class: 'phone-nav' }, prevBtn, navTxt, nextP), meta);
    out.append(left, right);
    paintPhone();
    run();
    return out;
  }

  function saveTpl() {
    if (!W.body.trim()) return toast('Write a message first', 'warn');
    const name = h('input', { type: 'text', placeholder: 'e.g. Certificate ready' });
    modal({ title: 'Save as template', body: field('Template name', name), actions: [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: async () => {
      try { await api('/templates', { method: 'POST', body: { name: name.value, body: W.body, variations: W.variations.filter((v) => v.trim()) } }); toast('Template saved'); return true; } catch (e) { fail(e); return false; }
    } }] });
  }

  /* ------------------------------------------------------------ step 4 */
  function step4() {
    if (!W.name) W.name = `Campaign ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`;
    const wa = store.wa ?? store.status?.whatsapp;
    const sum = h('div', { class: 'col', style: 'gap:8px' });
    const out = h('div', { class: 'grid g-main' });
    const nameIn = h('input', { type: 'text', value: W.name, maxlength: '120' });
    nameIn.addEventListener('input', () => { W.name = nameIn.value; });
    const when = h('div', { class: 'col', style: 'gap:10px' });
    const dt = h('input', { type: 'datetime-local', value: W.scheduledAt });
    dt.addEventListener('input', () => { W.scheduledAt = dt.value; });
    const dtWrap = h('div', { class: W.when === 'schedule' ? '' : 'hidden' }, field('Send at', dt, 'In your local time. The server must still be running then.'));
    const radio = (v, label, hint) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'when', checked: W.when === v, onChange: () => { W.when = v; dtWrap.classList.toggle('hidden', v !== 'schedule'); consentBox.classList.toggle('hidden', v === 'draft'); launch.lastElementChild.textContent = v === 'now' ? 'Send now' : v === 'schedule' ? 'Schedule it' : 'Save draft'; } }), h('span', null, h('b', null, label), ' ', h('small', { class: 'muted' }, hint)));
    when.append(radio('now', 'Send now', 'starts right away'), radio('schedule', 'Schedule', 'pick a date and time'), radio('draft', 'Save as draft', 'check it later, send when ready'), dtWrap);

    const mk = (key, label, ph) => { const i = h('input', { type: 'number', min: '0', placeholder: ph, value: W[key] }); i.addEventListener('input', () => { W[key] = i.value; }); return field(label, i); };
    const consent = h('input', { type: 'checkbox', checked: W.consent });
    consent.addEventListener('change', () => { W.consent = consent.checked; });
    const consentBox = h('div', { class: W.when === 'draft' ? 'hidden' : '' },
      banner('warn', 'Before you send', 'Only message people who agreed to hear from you. Everyone can reply STOP to opt out, and they will not be messaged again.'),
      h('label', { class: 'check', style: 'margin-top:10px' }, consent, h('span', null, 'I confirm these people agreed to receive this message.')));

    const launch = btn(W.when === 'now' ? 'Send now' : W.when === 'schedule' ? 'Schedule it' : 'Save draft', { icon: 'rocket', cls: 'primary lg', onClick: () => doLaunch(false) });

    async function doLaunch(force) {
      if (W.when !== 'draft' && !W.consent) return toast('Please tick the consent box', 'warn');
      if (W.when === 'schedule' && !W.scheduledAt) return toast('Choose when to send', 'warn');
      if (W.when === 'now' && wa && wa.state !== 'ready') {
        if (!(await confirmDialog('WhatsApp is not connected', 'The campaign will be created and start as soon as WhatsApp connects. Continue?', 'Continue'))) return;
      }
      const body = {
        name: W.name || 'Campaign', body: W.body, variations: W.variations.filter((v) => v.trim()), audience: W.audience, appendFooter: W.appendFooter,
        startNow: W.when === 'now', force,
      };
      if (W.when === 'schedule') body.scheduledAt = new Date(W.scheduledAt).toISOString();
      if (W.delayMin !== '') body.delayMinSec = Number(W.delayMin);
      if (W.delayMax !== '') body.delayMaxSec = Number(W.delayMax);
      if (W.dailyCap !== '') body.dailyCap = Number(W.dailyCap);
      if (W.attachment) body.attachmentId = W.attachment.id;
      try {
        const c = await api('/campaigns', { method: 'POST', body });
        toast(W.when === 'now' ? 'Campaign started 🚀' : W.when === 'schedule' ? 'Campaign scheduled ⏰' : 'Draft saved');
        W = fresh();
        navigate(`campaigns/${c.id}`);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'DUPLICATE_CAMPAIGN') {
          if (await confirmDialog('Looks like a repeat', e.message, 'Send anyway', true)) return doLaunch(true);
          return;
        }
        fail(e);
      }
    }

    api('/campaigns/preview', { method: 'POST', body: { body: W.body, variations: W.variations.filter((v) => v.trim()), audience: W.audience, appendFooter: W.appendFooter, sampleSize: 1 } }).then((p) => {
      clear(sum).append(
        row('Audience', W.audienceLabel), row('Will receive it', `${fmtNum(p.willSend)} people`),
        p.warnings.skippedOptedOut ? row('Skipped (opted out)', fmtNum(p.warnings.skippedOptedOut)) : null,
        p.warnings.skippedMissingField ? row('Skipped (missing data)', fmtNum(p.warnings.skippedMissingField)) : null,
        row('Estimated time', `${dur(p.estimate.minutes * 60)}${p.estimate.daysAtDailyCap > 1 ? ` over ${p.estimate.daysAtDailyCap} days (limit ${p.estimate.dailyCap}/day)` : ''}`),
        row('Attachment', W.attachment?.filename ?? 'none'), row('Opt-out line', W.appendFooter ? 'included' : 'not included'));
      if (p.willSend > p.estimate.dailyCap) sum.append(banner('info', null, `Your daily limit is ${p.estimate.dailyCap}. The rest will continue on the next days automatically.`));
    }).catch((e) => clear(sum).append(banner('bad', null, e.message)));

    out.append(
      h('div', { class: 'col' },
        h('div', { class: 'card' }, h('h3', null, 'Name this campaign'), field('Campaign name', nameIn)),
        h('div', { class: 'card' }, h('h3', null, ico('clock'), 'When?'), when),
        h('div', { class: 'card' }, h('details', null, h('summary', null, 'Advanced timing (optional)'), h('div', { class: 'form-grid' }, mk('delayMin', 'Shortest wait between messages (sec)', `default ${settings.delayMinSec}`), mk('delayMax', 'Longest wait (sec)', `default ${settings.delayMaxSec}`), mk('dailyCap', 'Messages per day for this campaign', `default ${settings.dailyCap}`)))),
        consentBox,
        h('div', { class: 'wiz-foot' }, btn('Back', { onClick: () => go(3) }), launch)),
      h('div', { class: 'col sticky' },
        h('div', { class: 'card' }, h('h3', null, 'Summary'), sum),
        wa?.provider === 'webjs' ? banner('warn', 'Account safety', 'WhatsApp Web automation is unofficial. Keep the daily limit low and use a spare number.') : null));
    return out;
  }
  const row = (a, b) => h('div', { class: 'row between' }, h('span', { class: 'muted' }, a), h('b', { style: 'text-align:right' }, b));

  draw();
  return () => { alive = false; };
}
