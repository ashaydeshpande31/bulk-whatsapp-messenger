import { api, btn, clear, confirmDialog, debounce, download, empty, fail, field, fmtDate, fmtNum, h, ico, modal, onEvent, pager, toast } from '../js/core.js';

export default async function contacts(root, { navigate }) {
  const q = { search: '', tag: '', optedOut: '', page: 1 };
  const picked = new Set();
  const body = h('div');
  let alive = true;
  let tagsCache = [];
  root.append(h('div', { class: 'page-head' },
    h('div', null, h('h1', null, 'Contacts'), h('p', null, 'Everyone you have imported. People who reply STOP are blocked automatically.')),
    h('div', { class: 'row wrap' }, btn('Export CSV', { icon: 'download', onClick: () => download(`/contacts/export.csv?${new URLSearchParams(Object.fromEntries(Object.entries({ search: q.search, tag: q.tag, optedOut: q.optedOut }).filter(([, v]) => v)))}`) }),
      btn('Add contact', { icon: 'plus', onClick: () => editor() }), btn('Import file', { icon: 'upload', cls: 'primary', onClick: () => navigate('new') }))), body);

  function editor(c) {
    const name = h('input', { type: 'text', value: c?.name ?? '' });
    const phone = h('input', { type: 'tel', value: c?.phone ?? '', placeholder: '+91 98765 43210', disabled: Boolean(c) });
    const tags = h('input', { type: 'text', value: (c?.tags ?? []).join(', '), placeholder: 'class-a, volunteers' });
    const extra = h('textarea', { rows: '3', placeholder: 'city = Amravati\nbatch = 2026' });
    extra.value = Object.entries(c?.fields ?? {}).map(([k, v]) => `${k} = ${v}`).join('\n');
    modal({ title: c ? 'Edit contact' : 'Add a contact', body: h('div', { class: 'col' },
      field('Name', name), field('Phone number', phone, c ? 'The number cannot be changed. Add a new contact instead.' : 'With country code, or just the local number.'), field('Tags', tags, 'Comma separated'),
      field('Extra details (one per line, key = value)', extra, 'Use them in messages like {city}.')),
    actions: [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: async () => {
      const fields = {};
      for (const line of extra.value.split('\n')) { const i = line.indexOf('='); if (i > 0) fields[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
      const payload = { name: name.value, tags: tags.value.split(',').map((t) => t.trim()).filter(Boolean), fields };
      try {
        if (c) await api(`/contacts/${c.id}`, { method: 'PATCH', body: payload });
        else await api('/contacts', { method: 'POST', body: { ...payload, phone: phone.value } });
        toast(c ? 'Saved' : 'Contact added'); draw(); return true;
      } catch (e) { fail(e); return false; }
    } }] });
  }

  async function bulk(action, tagsInput) {
    try {
      const r = await api('/contacts/bulk', { method: 'POST', body: { ids: [...picked], action, tags: tagsInput } });
      toast(`${fmtNum(r.affected ?? picked.size)} contact(s) updated`); picked.clear(); draw();
    } catch (e) { fail(e); }
  }
  function askTags(action, title) {
    const t = h('input', { type: 'text', placeholder: 'tag1, tag2' });
    modal({ title, body: field('Tags', t, 'Comma separated'), actions: [{ label: 'Cancel' }, { label: 'Apply', cls: 'primary', onClick: async () => { const tags = t.value.split(',').map((x) => x.trim()).filter(Boolean); if (!tags.length) { toast('Type at least one tag', 'warn'); return false; } await bulk(action, tags); return true; } }] });
  }

  /* ---- phone contacts: save every number on the phone in one go, and remove them again ---- */
  const phoneBox = h('div');
  let pb = null;
  const paintPhone = () => {
    if (!pb || !pb.supported) { clear(phoneBox); return; }
    const pct = pb.total ? Math.round((pb.done / pb.total) * 100) : 0;
    const go = async (path, body) => { try { await api(path, { method: 'POST', body }); } catch (e) { fail(e); } };
    clear(phoneBox).append(h('div', { class: 'card', style: 'margin-bottom:14px' },
      h('h3', null, ico('users'), 'Phone contacts ', h('small', null, 'optional: WhatsApp sees saved numbers as people you know')),
      pb.running
        ? h('div', null,
            h('p', { class: 'muted' }, `${pb.mode === 'save' ? 'Saving' : 'Removing'} numbers… ${fmtNum(pb.done)} of ${fmtNum(pb.total)} (${pct}%). It goes slowly on purpose, about 3 seconds each.`),
            h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill live', style: `width:${pct}%` })), h('div', { class: 'sp' }),
            btn('Stop', { cls: 'sm', onClick: () => go('/phonebook/cancel') }))
        : h('div', null,
            h('p', { class: 'muted' }, `${fmtNum(pb.onPhone)} saved on the phone by this app · ${fmtNum(pb.notYetSaved)} not saved yet. Numbers your phone already had are never changed or removed.`),
            pb.finishedAt ? h('p', null, `Last run: ${fmtNum(pb.changed)} done${pb.skipped ? `, ${fmtNum(pb.skipped)} already on the phone` : ''}${pb.failed ? `, ${fmtNum(pb.failed)} failed` : ''}.`) : null,
            h('div', { class: 'row wrap' },
              btn('Save all on the phone', { icon: 'users', cls: 'sm primary', onClick: async () => { if (await confirmDialog('Save all numbers on the phone?', `${fmtNum(pb.notYetSaved)} contact(s) will be added to the contacts of the phone linked to WhatsApp, using the names from your list. It takes about 3 seconds per number.`, 'Save them')) go('/phonebook/save', {}); } }),
              btn('Remove saved numbers from the phone', { icon: 'trash', cls: 'sm', onClick: async () => { if (await confirmDialog('Remove them from the phone?', `${fmtNum(pb.onPhone)} number(s) that this app saved will be deleted from the phone's contacts. Your contacts here in the app stay.`, 'Remove', true)) go('/phonebook/remove', {}); } })))));
  };
  const loadPhone = async () => { try { pb = await api('/phonebook'); paintPhone(); } catch { /* not important */ } };
  const stopPhone = onEvent('phonebook', (d) => { pb = d; paintPhone(); });
  loadPhone();
  root.insertBefore(phoneBox, body);

  async function draw() {
    const params = new URLSearchParams({ page: q.page, pageSize: 15, sort: 'created_at', order: 'desc', ...Object.fromEntries(Object.entries({ search: q.search, tag: q.tag, optedOut: q.optedOut }).filter(([, v]) => v)) });
    let res, st;
    try { [res, st, tagsCache] = await Promise.all([api(`/contacts?${params}`), api('/contacts/stats'), api('/contacts/tags')]); } catch (e) { return fail(e); }
    if (!alive) return;
    const search = h('input', { type: 'search', placeholder: 'Search name or number…', value: q.search });
    search.addEventListener('input', debounce(() => { q.search = search.value; q.page = 1; draw(); }, 350));
    const chip = (label, val) => h('button', { type: 'button', class: `chipf ${q.tag === val ? 'on' : ''}`, 'aria-pressed': String(q.tag === val), onClick: () => { q.tag = q.tag === val ? '' : val; q.page = 1; draw(); } }, label);
    const tagSel = h('div', { class: 'chipf-row' }, chip('All', ''), ...tagsCache.map((t) => chip(`${t.tag} (${t.count})`, t.tag)));
    tagSel.firstChild.classList.toggle('on', !q.tag);
    const stSel = h('select', null, ...[['', 'Everyone'], ['false', 'Active only'], ['true', 'Opted out']].map(([v, l]) => h('option', { value: v, selected: v === q.optedOut }, l)));
    stSel.addEventListener('change', () => { q.optedOut = stSel.value; q.page = 1; draw(); });

    const all = h('input', { type: 'checkbox', checked: res.items.length > 0 && res.items.every((c) => picked.has(c.id)), 'aria-label': 'Select all on this page' });
    all.addEventListener('change', () => { res.items.forEach((c) => (all.checked ? picked.add(c.id) : picked.delete(c.id))); draw(); });
    const rows = res.items.map((c) => {
      const cb = h('input', { type: 'checkbox', checked: picked.has(c.id), 'aria-label': `Select ${c.name || c.phone}` });
      cb.addEventListener('change', () => { cb.checked ? picked.add(c.id) : picked.delete(c.id); bar(); });
      return h('tr', null, h('td', null, cb), h('td', null, h('div', { class: 'who' }, h('span', { class: 'av' }, ((c.name || '#').trim()[0] ?? '#').toUpperCase()), h('b', { class: 'pii' }, c.name || '—'))), h('td', { class: 'mono pii' }, '+' + c.phone),
        h('td', null, ...c.tags.map((t) => h('span', { class: 'tag' }, t))),
        h('td', null, c.optedOut ? h('span', { class: 'badge failed', title: `since ${fmtDate(c.optedOutAt)} (${c.optOutSource ?? ''})` }, 'opted out') : h('span', { class: 'badge sent' }, 'active')),
        h('td', { class: 'nowrap' }, btn('', { icon: 'gear', cls: 'sm ghost', title: 'Edit', onClick: () => editor(c) }),
          btn('', { icon: c.optedOut ? 'check' : 'x', cls: 'sm ghost', title: c.optedOut ? 'Allow messages again' : 'Mark as opted out', onClick: async () => { try { await api(`/contacts/${c.id}/${c.optedOut ? 'opt-in' : 'opt-out'}`, { method: 'POST' }); draw(); } catch (e) { fail(e); } } }),
          btn('', { icon: 'trash', cls: 'sm ghost', title: 'Delete', onClick: async () => { if (!(await confirmDialog('Delete this contact?', `${c.name || c.phone} will be removed.`, 'Delete', true))) return; try { await api(`/contacts/${c.id}`, { method: 'DELETE' }); picked.delete(c.id); draw(); } catch (e) { fail(e); } } })));
    });
    const actions = h('div', { class: 'row wrap banner info', style: 'margin-bottom:12px' });
    function bar() {
      actions.classList.toggle('hidden', picked.size === 0);
      clear(actions).append(h('b', null, `${picked.size} selected`), h('div', { class: 'grow' }),
        btn('Add tag', { cls: 'sm', onClick: () => askTags('addTags', 'Add tags') }), btn('Remove tag', { cls: 'sm', onClick: () => askTags('removeTags', 'Remove tags') }),
        btn('Opt out', { cls: 'sm', onClick: () => bulk('optOut') }), btn('Allow again', { cls: 'sm', onClick: () => bulk('optIn') }),
        btn('Delete', { cls: 'sm danger', onClick: async () => { if (await confirmDialog('Delete selected contacts?', `${picked.size} contact(s) will be removed for good.`, 'Delete', true)) bulk('delete'); } }));
    }
    bar();
    clear(body).append(
      h('div', { class: 'row wrap', style: 'margin-bottom:14px' },
        h('span', { class: 'badge sent' }, `${fmtNum(st.active)} active`), h('span', { class: 'badge failed' }, `${fmtNum(st.optedOut)} opted out`), h('span', { class: 'badge draft' }, `${fmtNum(st.total)} total`)),
      h('div', { class: 'toolbar' }, search, tagSel, stSel), actions,
      res.items.length
        ? h('div', null, h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, all), h('th', null, 'Name'), h('th', null, 'Number'), h('th', null, 'Tags'), h('th', null, 'Status'), h('th', null, ''))), h('tbody', null, ...rows))), pager(res.page, res.totalPages, res.total, (p) => { q.page = p; draw(); }))
        : empty('👥', 'No contacts found', q.search || q.tag || q.optedOut ? 'Try clearing the filters.' : 'Import a CSV or Excel file to get started.', btn('Import a file', { cls: 'primary', icon: 'upload', onClick: () => navigate('new') })));
    if (document.activeElement === document.body && q.search) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
  }
  await draw();
  return () => { alive = false; stopPhone?.(); };
}
