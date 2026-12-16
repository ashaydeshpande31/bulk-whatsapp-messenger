import { api, btn, clear, confirmDialog, empty, fail, field, fmtDate, h, ico, modal, toast } from '../js/core.js';

export default async function templates(root, { navigate }) {
  const body = h('div');
  let alive = true;
  root.append(h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Templates'), h('p', null, 'Messages you use again and again. Pick one when you write a campaign.')), btn('New template', { icon: 'plus', cls: 'primary', onClick: () => editor() })), body);

  function editor(t) {
    const name = h('input', { type: 'text', value: t?.name ?? '', placeholder: 'Certificate ready' });
    const text = h('textarea', { rows: '7', placeholder: 'Hi {name|there}, …' }); text.value = t?.body ?? '';
    const vars = h('textarea', { rows: '4', placeholder: 'Optional. Separate variations with a line containing only ---' }); vars.value = (t?.variations ?? []).join('\n---\n');
    modal({ title: t ? 'Edit template' : 'New template', body: h('div', { class: 'col' }, field('Name', name), field('Message', text, 'Use {name}, {city} … or {name|there} to give a fallback.'), field('Variations', vars)),
      actions: [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: async () => {
        const payload = { name: name.value, body: text.value, variations: vars.value.split(/\n---\n/).map((v) => v.trim()).filter(Boolean) };
        try { if (t) await api(`/templates/${t.id}`, { method: 'PUT', body: payload }); else await api('/templates', { method: 'POST', body: payload }); toast('Saved'); draw(); return true; } catch (e) { fail(e); return false; }
      } }] });
  }

  async function draw() {
    let list;
    try { list = await api('/templates'); } catch (e) { return fail(e); }
    if (!alive) return;
    clear(body).append(list.length
      ? h('div', { class: 'grid g3' }, ...list.map((t) => h('div', { class: 'card hover col' },
        h('div', { class: 'row between' }, h('b', null, t.name), h('small', { class: 'faint' }, fmtDate(t.updatedAt))),
        h('div', { class: 'phone-screen', style: 'min-height:0;border-radius:14px' }, h('div', { class: 'phone-body', style: 'padding:10px' }, h('div', { class: 'bubble', style: 'font-size:12.5px;max-height:150px;overflow:hidden' }, t.body))),
        h('div', { class: 'chips' }, ...t.fields.map((f) => h('span', { class: 'chip static', style: 'color:var(--amber)' }, `{${f}}`)), t.variations.length ? h('span', { class: 'tag' }, `${t.variations.length} variation(s)`) : null),
        h('div', { class: 'row', style: 'margin-top:auto' }, btn('Edit', { cls: 'sm', onClick: () => editor(t) }),
          btn('', { icon: 'trash', cls: 'sm danger', title: 'Delete', onClick: async () => { if (!(await confirmDialog('Delete this template?', t.name, 'Delete', true))) return; try { await api(`/templates/${t.id}`, { method: 'DELETE' }); draw(); } catch (e) { fail(e); } } }),
          btn('Use', { cls: 'sm primary right', icon: 'rocket', onClick: () => navigate('new') })))))
      : empty('📝', 'No templates yet', 'Save a message from the campaign page, or create one here.', btn('New template', { cls: 'primary', icon: 'plus', onClick: () => editor() })));
  }
  await draw();
  return () => { alive = false; };
}
