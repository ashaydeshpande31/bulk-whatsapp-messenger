import fs from 'node:fs';
import path from 'node:path';
import { badRequest } from '../utils/http.js';

/** Total size in bytes of every file under a folder (0 if it does not exist). */
function folderSize(dir) {
  let total = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) total += folderSize(p);
      else total += fs.statSync(p).size;
    }
  } catch {
    /* folder not there yet */
  }
  return total;
}

function emptyFolder(dir) {
  try {
    for (const e of fs.readdirSync(dir)) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
  } catch {
    /* nothing to remove */
  }
}

export const ERASE_TARGETS = ['imports', 'history', 'contacts', 'whatsapp', 'everything'];

export function createPrivacyService(ctx) {
  const { db, config, provider, logger } = ctx;
  const count = (sql) => db.prepare(sql).get().n;

  return {
    /** An honest, live picture of what is stored and where it goes. */
    report() {
      const wa = provider.getStatus();
      return {
        stored: {
          folder: config.DATA_DIR,
          contacts: count('SELECT COUNT(*) n FROM contacts'),
          messages: count('SELECT COUNT(*) n FROM messages'),
          campaigns: count('SELECT COUNT(*) n FROM campaigns'),
          importedFiles: count('SELECT COUNT(*) n FROM imports'),
          attachments: count('SELECT COUNT(*) n FROM attachments'),
          attachmentBytes: folderSize(config.DIRS.uploads),
          whatsappLoginBytes: folderSize(config.DIRS.session),
        },
        whatsapp: { provider: provider.name, state: wa.state },
        protection: {
          onlyThisComputer: ['127.0.0.1', 'localhost', '::1'].includes(config.HOST),
          host: config.HOST,
          passwordSet: Boolean(config.API_KEY),
          logsHideNumbers: true,
          browserCaching: 'off',
          uploadedFilesDeletedAfterDays: ctx.settings.get().importRetentionDays,
        },
        leavesYourComputer:
          provider.name === 'cloud'
            ? ['Messages you send go to Meta (graph.facebook.com) through the official WhatsApp Business API.']
            : provider.name === 'webjs'
              ? ['Only the messages you send, through your own linked WhatsApp, to WhatsApp\'s servers (the same as sending from your phone).']
              : ['Nothing. Demo mode sends nothing anywhere.'],
        neverSent: ['No analytics', 'No tracking', 'No contact lists or numbers to any other server', 'No fonts or scripts loaded from the internet'],
      };
    },

    /** Permanently deletes data. `what` is one of ERASE_TARGETS. */
    async erase(what) {
      if (!ERASE_TARGETS.includes(what)) throw badRequest('BAD_TARGET', `Choose one of: ${ERASE_TARGETS.join(', ')}`);
      const all = what === 'everything';
      const done = [];

      if ((all || what === 'history' || what === 'contacts') && count("SELECT COUNT(*) n FROM campaigns WHERE status IN ('queued','running','scheduled')")) {
        throw badRequest('CAMPAIGN_ACTIVE', 'A campaign is still running or scheduled. Pause or cancel it first, then try again.');
      }

      if (all || what === 'imports') {
        db.prepare('DELETE FROM imports').run(); // also clears the lists of people read from your files
        done.push('imported files');
      }
      if (all || what === 'history') {
        const files = db.prepare('SELECT path FROM attachments').all();
        db.prepare('DELETE FROM campaigns').run(); // messages go with them
        db.prepare('DELETE FROM messages').run();
        db.prepare('DELETE FROM activity').run();
        db.prepare('DELETE FROM attachments').run();
        for (const f of files) fs.rmSync(f.path, { force: true });
        emptyFolder(config.DIRS.uploads);
        done.push('campaigns, sent messages and attachments');
      }
      if (all || what === 'contacts') {
        db.prepare('DELETE FROM contacts').run();
        done.push('contacts');
      }
      if (all || what === 'whatsapp') {
        await provider.logout();
        // the browser may need a moment to let go of its files
        await new Promise((r) => setTimeout(r, 1500));
        emptyFolder(config.DIRS.session);
        done.push('WhatsApp login');
      }
      emptyFolder(config.DIRS.tmp);
      try {
        db.pragma('wal_checkpoint(TRUNCATE)');
        db.prepare('VACUUM').run(); // so deleted rows are not left behind inside the database file
      } catch (err) {
        logger.warn({ err: err.message }, 'Database could not be compacted after erasing');
      }
      logger.info({ what }, 'Data erased');
      return { erased: done };
    },
  };
}
