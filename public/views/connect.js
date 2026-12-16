import { api, banner, btn, clear, confirmDialog, fail, field, h, ico, onEvent, store, toast } from '../js/core.js';

const TEXT = {
  ready: ['✓', 'Connected', 'WhatsApp is linked and ready to send.'],
  qr: ['▦', 'Scan the QR code', 'Open WhatsApp on your phone and link this device.'],
  initializing: ['…', 'Starting up', 'Opening WhatsApp Web in the background. The first start can take a minute.'],
  authenticated: ['…', 'Logging in', 'QR accepted. Loading your chats…'],
  error: ['!', 'Connection problem', 'Something went wrong. See the message below.'],
  disconnected: ['○', 'Not connected', 'Press Connect to start.'],
};

export default async function connect(root) {
  const box = h('div');
  root.append(box);
  let alive = true;

  async function draw(wa) {
    if (!alive) return;
    const st = store.status ?? (await api('/status'));
    const [sym, title, sub] = TEXT[wa.state] ?? TEXT.disconnected;
    const isMock = wa.provider === 'mock';
    const left = h('div', { class: 'card', style: 'text-align:center' },
      wa.state === 'qr' && wa.qr
        ? h('div', { class: 'qr-box' }, h('img', { src: wa.qr, alt: 'WhatsApp QR code' }))
        : h('div', { class: `big-state ${wa.state}` }, sym),
      h('h2', { style: 'margin:14px 0 4px' }, title),
      h('p', { class: 'muted' }, sub),
      isMock ? h('p', { class: 'muted' }, 'Demo mode: nothing is really sent.') : null,
      wa.info?.pushname ? h('p', null, 'Linked account: ', h('b', null, wa.info.pushname)) : null,
      wa.error ? h('p', { class: 'error-text' }, wa.error) : null,
      h('div', { class: 'row', style: 'justify-content:center;margin-top:12px' },
        wa.state === 'ready' ? null : btn(wa.state === 'error' ? 'Try again' : 'Connect', { icon: 'link', cls: 'primary', onClick: async () => { try { await api('/whatsapp/connect', { method: 'POST' }); } catch (e) { fail(e); } } }),
        btn('Log out', { icon: 'x', cls: 'danger', onClick: async () => {
          if (!(await confirmDialog('Log out of WhatsApp?', 'This unlinks the number from this app. You will need to scan the QR code again.', 'Log out', true))) return;
          try { await api('/whatsapp/logout', { method: 'POST' }); toast('Logged out', 'warn'); } catch (e) { fail(e); }
        } })));

    const how = h('div', { class: 'card' },
      h('h3', null, 'How to link your phone'),
      h('ol', { class: 'steps-list' },
        h('li', null, h('span', null, 'Open WhatsApp on your phone.')),
        h('li', null, h('span', null, 'Tap the menu (⋮) or Settings, then ', h('b', null, 'Linked devices'), '.')),
        h('li', null, h('span', null, 'Tap ', h('b', null, 'Link a device'), ' and point the camera at the QR code.')),
        h('li', null, h('span', null, 'Wait a few seconds. This page turns green when it works.'))),
      h('div', { class: 'sp' }),
      wa.provider === 'webjs'
        ? banner('warn', 'Please read', 'This uses your own WhatsApp through WhatsApp Web, which is an unofficial method. WhatsApp can restrict or ban numbers that send many messages. Use a spare number, keep the daily limit low, and only message people who agreed to hear from you. For serious use, the official WhatsApp Business Cloud API is the safe choice.')
        : wa.provider === 'cloud'
          ? banner('good', 'Official API', 'You are using the WhatsApp Business Cloud API. Messages to people who have not messaged you in the last 24 hours must use an approved template.')
          : banner('info', 'Demo mode', 'The mock provider lets you try the whole app without WhatsApp. Numbers ending in 0000, 1111, 2222 or 3333 imitate different problems.'));

    const parts = [h('div', { class: 'grid g2' }, left, how)];
    if (isMock) parts.push(h('div', { class: 'sp' }), simulator());
    clear(box).append(...parts);
    void st;
  }

  function simulator() {
    const phone = h('input', { type: 'text', placeholder: '919876543210', value: '' });
    const text = h('input', { type: 'text', value: 'STOP' });
    return h('div', { class: 'card' },
      h('h3', null, ico('phone'), 'Simulate a reply ', h('small', null, 'demo mode only')),
      h('p', { class: 'muted' }, 'Pretend a contact answered you. Send "STOP" and watch that person be blocked from future messages.'),
      h('div', { class: 'form-grid' }, field('Their phone number (with country code)', phone), field('Their reply', text)),
      h('div', { class: 'sp' }),
      btn('Send reply', { icon: 'send', onClick: async () => {
        try { await api('/dev/incoming', { method: 'POST', body: { phone: phone.value.replace(/\D/g, ''), text: text.value } }); toast('Reply delivered to the server. Check the contact.'); } catch (e) { fail(e); }
      } }));
  }

  try { await draw((await api('/whatsapp/status'))); } catch (e) { fail(e); }
  const off = onEvent('whatsapp', draw);
  return () => { alive = false; off(); };
}
