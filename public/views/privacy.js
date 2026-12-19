import { api, banner, btn, confirmDialog, fail, h, ico, toast } from '../js/core.js';
import { getAutoLock, isPrivate, setAutoLock, setPrivate } from '../js/privacy.js';

const mb = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

export default async function privacy(root) {
  let p;
  try { p = await api('/privacy'); } catch (e) { fail(e); return; }
  const row = (label, value, good) => h('div', { class: 'row between', style: 'padding:8px 0;border-bottom:1px solid var(--line)' }, h('span', { class: 'muted' }, label), h('b', { style: good === undefined ? '' : `color:var(--${good ? 'green' : 'amber'})` }, value));

  const maskOn = h('input', { type: 'checkbox', checked: isPrivate() });
  maskOn.addEventListener('change', () => { setPrivate(maskOn.checked); toast(maskOn.checked ? 'Names and numbers are now blurred' : 'Names and numbers are now visible', 'ok'); });

  const lockSel = h('select', null, ...[[0, 'Never'], [5, '5 minutes'], [10, '10 minutes'], [30, '30 minutes'], [60, '1 hour']].map(([v, t]) => h('option', { value: String(v), selected: getAutoLock() === v }, t)));
  lockSel.addEventListener('change', () => { setAutoLock(Number(lockSel.value)); toast('Saved'); });

  async function erase(what, title, text) {
    if (!(await confirmDialog(title, `${text} This cannot be undone.`, 'Delete for ever', true))) return;
    try {
      const r = await api('/privacy/erase', { method: 'POST', body: { what, confirm: 'DELETE' } });
      toast(`Deleted: ${r.erased.join(', ')}`, 'ok');
      setTimeout(() => location.reload(), 900);
    } catch (e) { fail(e); }
  }
  const eraseRow = (what, title, text, label = 'Delete') => h('div', { class: 'row between wrap', style: 'padding:10px 0;border-bottom:1px solid var(--line);gap:12px' },
    h('div', null, h('b', null, title), h('div', { class: 'muted', style: 'font-size:13px' }, text)),
    btn(label, { icon: 'trash', cls: 'sm', onClick: () => erase(what, title, text) }));

  const s = p.stored;
  root.append(
    h('div', { class: 'page-head', id: 'privacy' }, h('div', null, h('h2', { class: 'h-section' }, 'Privacy'), h('p', null, 'Your contacts and messages stay on this computer. Here is exactly what is stored and where it goes.'))),
    p.protection.onlyThisComputer ? null : banner('warn', 'Open to your network', `The server listens on ${p.protection.host}, so other devices on your network can reach it. Keep a strong API_KEY set, or change HOST to 127.0.0.1 in .env.`),
    !p.protection.passwordSet ? banner('warn', 'No password set', 'Anyone who can open this page can see your contacts. Set a long API_KEY in .env.') : null,

    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h3', null, ico('shield'), 'What protects you'),
        row('Reachable only from this computer', p.protection.onlyThisComputer ? 'Yes' : 'No', p.protection.onlyThisComputer),
        row('Password on the dashboard', p.protection.passwordSet ? 'Yes' : 'No', p.protection.passwordSet),
        row('Phone numbers in logs', 'Hidden', true),
        row('Browser keeps a copy of your data', 'No', true),
        row('Uploaded files deleted after', `${p.protection.uploadedFilesDeletedAfterDays} days`, true),
        h('div', { class: 'sp' }),
        h('label', { class: 'check' }, maskOn, h('span', null, 'Blur names and numbers on screen (move the mouse over one to see it)')),
        h('div', { class: 'sp' }),
        h('label', { class: 'field' }, h('span', null, 'Lock the dashboard when nobody uses it for'), lockSel)),
      h('div', { class: 'card' }, h('h3', null, ico('link'), 'What leaves this computer'),
        ...p.leavesYourComputer.map((t) => h('p', { style: 'margin:6px 0' }, t)),
        h('div', { class: 'sp' }),
        h('b', null, 'Never sent anywhere:'),
        h('ul', { style: 'margin:6px 0 0 18px' }, ...p.neverSent.map((t) => h('li', null, t))))),

    h('div', { class: 'card' }, h('h3', null, ico('list'), 'What is stored'),
      h('p', { class: 'muted' }, `Folder: ${s.folder}`),
      row('Contacts', String(s.contacts)), row('Campaigns', String(s.campaigns)), row('Sent and queued messages', String(s.messages)),
      row('Uploaded contact files', String(s.importedFiles)), row('Attachments', `${s.attachments} (${mb(s.attachmentBytes)})`),
      row('WhatsApp login on this computer', s.whatsappLoginBytes ? mb(s.whatsappLoginBytes) : 'None')),

    h('div', { class: 'card' }, h('h3', null, ico('trash'), 'Delete your data'),
      h('p', { class: 'muted' }, 'Everything is deleted from this computer for good. Nothing is kept anywhere else.'),
      eraseRow('imports', 'Uploaded contact files', 'Removes the lists read from your files. Your saved contacts stay.'),
      eraseRow('history', 'Campaign history', 'Removes campaigns, every sent message, the activity log and attachments.'),
      eraseRow('contacts', 'All contacts', 'Removes every saved contact and opt-out. Numbers saved on the phone stay there: remove them first on the Contacts page.'),
      eraseRow('whatsapp', 'WhatsApp login', 'Logs out and deletes the saved login. You will scan a new QR code next time.', 'Log out'),
      eraseRow('everything', 'Everything above', 'Contacts, files, campaigns, messages and the WhatsApp login.', 'Delete all')));
}
