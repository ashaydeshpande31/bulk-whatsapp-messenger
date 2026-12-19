import privacyView from './privacy.js';
import { api, banner, btn, fail, field, h, ico, store, toast } from '../js/core.js';

export default async function settings(root) {
  let s;
  try { s = await api('/settings'); } catch (e) { fail(e); return; }
  const num = (key, label, hint, { min = 0, step = 1 } = {}) => { const i = h('input', { type: 'number', min, step, value: s[key] }); i.dataset.key = key; return field(label, i, hint); };
  const chk = (key, label) => { const i = h('input', { type: 'checkbox', checked: s[key] }); i.dataset.key = key; return h('label', { class: 'check' }, i, h('span', null, label)); };
  const txt = (key, label, hint, area) => { const i = h(area ? 'textarea' : 'input', { type: 'text', rows: area ? '3' : undefined, value: area ? undefined : s[key] }); if (area) i.value = s[key]; i.dataset.key = key; return field(label, i, hint); };

  const wStart = h('input', { type: 'time', value: s.sendWindow.start }), wEnd = h('input', { type: 'time', value: s.sendWindow.end });
  const wOn = h('input', { type: 'checkbox', checked: s.sendWindow.enabled });
  const kw = h('input', { type: 'text', value: s.optOutKeywords.join(', ') });
  const replyOn = h('input', { type: 'checkbox', checked: s.optOutReply.enabled });
  const replyTxt = h('textarea', { rows: '3' }); replyTxt.value = s.optOutReply.text;

  const form = h('div', { class: 'grid g2 settings-grid' },
    h('div', { class: 'span2' }, banner('info', 'Why limits matter', 'Slow, human-like sending protects your number. Low daily limits, random pauses and breaks make a ban much less likely. They are on by default; change them only if you know what you are doing.')),
    h('div', { class: 'card' }, h('h3', null, ico('clock'), 'Sending speed and limits'), h('div', { class: 'form-grid' },
      num('dailyCap', 'Messages per day', 'Across all campaigns. Starting low (like 30) is safest. The server also has a hard safety limit set in .env (MAX_DAILY_MESSAGES, 30 by default for WhatsApp Web).', { min: 1 }),
      num('delayMinSec', 'Shortest wait between messages (sec)', '', { min: 0 }), num('delayMaxSec', 'Longest wait between messages (sec)', 'A random time in between is used.', { min: 0 }),
      num('batchSize', 'Messages before a long break', '0 means no breaks', { min: 0 }), num('batchPauseMinSec', 'Break at least (sec)', '', { min: 0 }), num('batchPauseMaxSec', 'Break at most (sec)', '', { min: 0 }),
      num('maxUnregisteredInRow', 'Pause after this many numbers in a row that are not on WhatsApp', 'Protects the account from a bad list. 0 turns it off.', { min: 0 }),
      num('maxAttempts', 'Tries per message', 'For temporary errors', { min: 1 }), num('maxConsecutiveFailures', 'Stop after this many failures in a row', 'Protects the account if something is wrong', { min: 1 }))),
    h('div', { class: 'card' }, h('h3', null, ico('shield'), 'Look like a real person'),
      h('div', { class: 'col' }, chk('warmUp', 'Warm-up: start at 10 messages a day and add 5 each day until the daily limit'), chk('typingSimulation', 'Show "typing…" for a few seconds before each message'), chk('saveContacts', 'Save each number in the phone\'s contacts just before messaging it (uses the name from your list)'))),
    h('div', { class: 'card' }, h('h3', null, 'Allowed sending hours'),
      h('label', { class: 'check' }, wOn, h('span', null, 'Only send between these times (server local time)')), h('div', { class: 'sp' }),
      h('div', { class: 'form-grid' }, field('From', wStart), field('Until', wEnd))),
    h('div', { class: 'card' }, h('h3', null, ico('shield'), 'Consent and opt-out'),
      h('div', { class: 'col' }, chk('appendFooter', 'Add an opt-out line to every message'), h('div', { class: 'sp' }),
      txt('optOutFooter', 'Opt-out line', 'Shown at the end of each message'),
      field('Words that count as opting out', kw, 'Comma separated. Anyone who replies with one of these is blocked.'),
      h('label', { class: 'check' }, replyOn, h('span', null, 'Send a confirmation reply when someone opts out')), h('div', { class: 'sp' }), field('Confirmation text', replyTxt))),
    h('div', { class: 'card' }, h('h3', null, 'Duplicates and defaults'), h('div', { class: 'form-grid' },
      num('duplicateWindowHours', 'Block the same message to the same people for (hours)', '0 turns this off', { min: 0 }), num('recentDuplicateHours', 'Skip anyone messaged in the last (hours)', '0 turns this off', { min: 0 }),
      txt('defaultCountry', 'Default country code (2 letters)', 'For numbers without a country code'), txt('fallbackName', 'Name to use when a contact has none', 'Used for {name}'),
      num('importRetentionDays', 'Delete uploaded files after (days)', 'Contacts you imported stay', { min: 1 })),
      h('div', { class: 'sp' }), chk('autoResumeOnStart', 'Resume running campaigns automatically after a restart (otherwise they wait for you)')));

  async function save() {
    const next = { sendWindow: { enabled: wOn.checked, start: wStart.value || '09:00', end: wEnd.value || '21:00' }, optOutKeywords: kw.value.split(',').map((k) => k.trim()).filter(Boolean), optOutReply: { enabled: replyOn.checked, text: replyTxt.value } };
    for (const el of form.querySelectorAll('[data-key]')) {
      const k = el.dataset.key;
      next[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
    }
    if (typeof next.defaultCountry === 'string') next.defaultCountry = next.defaultCountry.toUpperCase();
    try { s = await api('/settings', { method: 'PUT', body: next }); if (store.status) store.status.settings = s; toast('Settings saved'); } catch (e) { fail(e); }
  }

  root.append(h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Settings & Privacy'), h('p', null, 'Safe defaults are already set. Changes apply to new messages immediately. Privacy options are further down.')), btn('Save changes', { icon: 'check', cls: 'primary', onClick: save })), form,
    h('div', { class: 'wiz-foot' }, h('span'), btn('Save changes', { icon: 'check', cls: 'primary lg', onClick: save })));
  const privBox = h('div', { class: 'priv-section' });
  root.append(privBox);
  await privacyView(privBox);
}
