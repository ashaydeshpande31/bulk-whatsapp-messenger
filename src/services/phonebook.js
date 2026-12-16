import { badRequest, conflict } from '../utils/http.js';

const wait = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/**
 * Saves contacts in the phone's address book in one go, and removes them again afterwards.
 * Only numbers this app saved itself are ever removed: a number the phone already had is never touched.
 */
export function createPhonebookService(ctx) {
  const { db, config, events, provider, logger } = ctx;
  let job = null;
  let cancelled = false;

  const idle = () => ({ running: false, mode: null, total: 0, done: 0, changed: 0, skipped: 0, failed: 0, finishedAt: null });
  let state = idle();
  const push = () => events.publish('phonebook', service.status());

  const rows = (mode, campaignId) => {
    const scope = campaignId ? 'AND c.id IN (SELECT contact_id FROM messages WHERE campaign_id = ? AND contact_id IS NOT NULL)' : '';
    const flag = mode === 'save' ? 'c.saved_on_phone = 0 AND c.opted_out = 0' : 'c.saved_on_phone = 1';
    return db.prepare(`SELECT c.id, c.name, c.phone FROM contacts c WHERE ${flag} ${scope} ORDER BY c.id`).all(...(campaignId ? [campaignId] : []));
  };

  async function run(mode, list) {
    cancelled = false;
    state = { ...idle(), running: true, mode, total: list.length };
    push();
    const mark = db.prepare('UPDATE contacts SET saved_on_phone = ? WHERE id = ?');
    for (const c of list) {
      if (cancelled || provider.getStatus().state !== 'ready') break;
      if (mode === 'save') {
        const r = await provider.saveContact(c.phone, c.name);
        if (r === 'saved') {
          mark.run(1, c.id);
          state.changed++;
        } else if (r === 'existing') state.skipped++;
        else state.failed++;
      } else if (await provider.deleteContact(c.phone)) {
        mark.run(0, c.id);
        state.changed++;
      } else state.failed++;
      state.done++;
      push();
      // go slowly, like a person would
      await wait(config.isTest ? 0 : 1500 + Math.random() * 2000);
    }
    state.running = false;
    state.finishedAt = new Date().toISOString();
    logger.info({ mode, done: state.done, changed: state.changed, failed: state.failed }, 'Phone contacts job finished');
    push();
  }

  function start(mode, campaignId) {
    if (state.running) throw conflict('BUSY', 'Another phone-contacts job is still running');
    if (provider.getStatus().state !== 'ready') throw badRequest('NOT_CONNECTED', 'Connect WhatsApp first (Connection page).');
    if (db.prepare("SELECT 1 FROM campaigns WHERE status = 'running'").get()) throw badRequest('CAMPAIGN_RUNNING', 'A campaign is sending right now. Wait until it finishes.');
    const list = rows(mode, campaignId);
    if (!list.length) throw badRequest('NOTHING_TO_DO', mode === 'save' ? 'Every active contact is already saved on the phone.' : 'No numbers saved by this app are left on the phone.');
    job = run(mode, list).catch((err) => {
      logger.error({ err }, 'Phone contacts job failed');
      state.running = false;
      push();
    });
    return { started: true, total: list.length };
  }

  const service = {
    status() {
      const c = (sql) => db.prepare(sql).get().n;
      return {
        ...state,
        onPhone: c('SELECT COUNT(*) n FROM contacts WHERE saved_on_phone = 1'),
        notYetSaved: c('SELECT COUNT(*) n FROM contacts WHERE saved_on_phone = 0 AND opted_out = 0'),
        supported: provider.name === 'webjs' || provider.name === 'mock',
      };
    },
    save: (campaignId) => start('save', campaignId),
    remove: (campaignId) => start('delete', campaignId),
    cancel() {
      cancelled = true;
      return { cancelled: state.running };
    },
    async shutdown() {
      cancelled = true;
      await job;
    },
  };
  return service;
}
