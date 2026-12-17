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
  let testMsg = null; // the last test result stays on screen even when the page redraws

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
        wa.state === 'ready' && !isMock ? h('input', { id: 'test-phone', placeholder: 'Friend\'s number (optional)', style: 'max-width:190px', inputmode: 'tel' }) : null,
        wa.state === 'ready' && !isMock ? btn('Send a test message', { icon: 'send', cls: '', onClick: async (ev) => {
          const b = ev?.currentTarget; if (b) b.disabled = true;
          const show = (kind, text) => { testMsg = [kind, text]; const o = document.getElementById('test-result'); if (o) clear(o).append(banner(kind, null, text)); };
          show('info', 'Sending a test message. This can take up to 30 seconds…');
          try {
            const to = (document.getElementById('test-phone')?.value ?? '').trim();
            const r = await api('/whatsapp/test', { method: 'POST', body: to ? { phone: to } : {} });
            const took = r.steps.map((x) => `${x.step}: ${x.ok ? 'OK' : 'FAILED'} (${(x.ms / 1000).toFixed(1)}s)`).join(' · ');
            show(r.ok ? 'good' : 'warn', r.ok ? `WhatsApp accepted the message and confirmed it. ${(document.getElementById('test-phone')?.value ?? '').trim() ? 'Ask that person if it arrived.' : 'Look at the top of your chat list for "You" or "Message yourself".'} ${took}` : `Test failed. ${took}. ${r.error}`);
          } catch (e) { show('warn', `Test could not run: ${e.message ?? e}`); } finally { if (b) b.disabled = false; }
        } }) : null,
        isMock ? null : btn('Log out', { icon: 'x', cls: 'danger', onClick: async () => {
          if (!(await confirmDialog('Log out of WhatsApp?', 'This unlinks the number from this app. You will need to scan the QR code again.', 'Log out', true))) return;
          try { await api('/whatsapp/logout', { method: 'POST' }); toast('Logged out', 'warn'); } catch (e) { fail(e); }
        } })),
      h('div', { id: 'test-result', style: 'margin-top:12px' }, testMsg ? banner(testMsg[0], null, testMsg[1]) : null));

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

    const parts = [modeCard(wa), h('div', { class: 'sp' }), h('div', { class: 'grid g2' }, left, how)];
    if (isMock) parts.push(h('div', { class: 'sp' }), simulator());
    clear(box).append(...parts);
    void st;
  }

  /** Switch between Demo (nothing is sent) and Real (your WhatsApp) right here, no .env editing. */
  function modeCard(wa) {
    const mode = wa.mode ?? (wa.provider === 'mock' ? 'demo' : 'real');
    const realName = wa.provider === 'cloud' ? 'the official WhatsApp Cloud API' : 'your own WhatsApp (QR code)';
    async function change(next) {
      if (next === mode) return;
      if (next === 'real' && !(await confirmDialog(
        'Switch to REAL mode?',
        `Messages will really be sent through ${realName}. Use a spare number, send only to people who agreed to hear from you, and keep the safe limits on. Your demo campaigns stay as they are; nothing from demo mode is sent again.`,
        'Yes, use real WhatsApp', true))) return;
      try {
        await api('/mode', { method: 'POST', body: { mode: next, confirm: true } });
        store.status = await api('/status');
        toast(next === 'real' ? 'Real mode. Scan the QR code below to link WhatsApp.' : 'Demo mode. Nothing will be sent.', next === 'real' ? 'warn' : 'info');
        draw(await api('/whatsapp/status'));
      } catch (e) { fail(e); }
    }
    const blocked = store.status?.mode?.blocker;
    const seg = (key, label, sub) => h('button', {
      type: 'button', class: `mode-opt ${mode === key ? 'on' : ''} ${key}`, 'aria-pressed': String(mode === key),
      onClick: () => change(key),
    }, h('b', null, label), h('small', null, sub));
    return h('div', { class: 'card' },
      h('h3', null, 'Mode'),
      h('div', { class: 'mode-switch' },
        seg('demo', 'Demo mode', 'Practice only. Nothing is sent.'),
        seg('real', 'Real mode', 'Sends real WhatsApp messages.')),
      blocked ? h('p', { class: 'muted' }, blocked) : h('p', { class: 'muted' }, 'You can switch any time while no campaign is running. Your WhatsApp login is kept, so switching back needs no new QR code.'));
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
