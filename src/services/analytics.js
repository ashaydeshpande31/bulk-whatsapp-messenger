import { localDay } from '../utils/time.js';

export function createAnalyticsService(ctx) {
  const { db, config, settings } = ctx;

  const reasonsFor = (where, params = []) =>
    db
      .prepare(`SELECT COALESCE(reason,'unknown') reason, status, COUNT(*) count FROM messages WHERE ${where} AND status IN ('failed','skipped') GROUP BY reason, status ORDER BY count DESC LIMIT 15`)
      .all(...params);

  return {
    overview() {
      const s = settings.get();
      const day = localDay(config.TIMEZONE);
      const messages = { pending: 0, sending: 0, sent: 0, failed: 0, skipped: 0 };
      for (const r of db.prepare('SELECT status, COUNT(*) n FROM messages GROUP BY status').all()) messages[r.status] = r.n;
      const campaigns = {};
      for (const r of db.prepare('SELECT status, COUNT(*) n FROM campaigns GROUP BY status').all()) campaigns[r.status] = r.n;
      const contacts = db.prepare('SELECT COUNT(*) total, COALESCE(SUM(opted_out),0) optedOut FROM contacts').get();

      const perDayRows = new Map(
        db.prepare("SELECT sent_day d, COUNT(*) n FROM messages WHERE status='sent' AND sent_day >= ? GROUP BY sent_day").all(localDay(config.TIMEZONE, new Date(Date.now() - 29 * 864e5))).map((r) => [r.d, r.n]),
      );
      const failedPerDay = new Map(
        db.prepare("SELECT date(updated_at) d, COUNT(*) n FROM messages WHERE status='failed' AND updated_at >= datetime('now','-30 days') GROUP BY date(updated_at)").all().map((r) => [r.d, r.n]),
      );
      const last30Days = [];
      for (let i = 29; i >= 0; i--) {
        const d = localDay(config.TIMEZONE, new Date(Date.now() - i * 864e5));
        last30Days.push({ date: d, sent: perDayRows.get(d) ?? 0, failed: failedPerDay.get(d) ?? 0 });
      }

      const delivery = db
        .prepare("SELECT COALESCE(SUM(delivery IN ('delivered','read')),0) delivered, COALESCE(SUM(delivery='read'),0) read FROM messages WHERE status='sent'")
        .get();
      const attempted = messages.sent + messages.failed;
      const topCampaigns = db
        .prepare(
          `SELECT c.id, c.name, c.status,
             SUM(m.status='sent') sent, SUM(m.status='failed') failed, COUNT(*) total
           FROM campaigns c JOIN messages m ON m.campaign_id=c.id GROUP BY c.id ORDER BY c.id DESC LIMIT 5`,
        )
        .all();

      return {
        contacts: { total: contacts.total, optedOut: contacts.optedOut, active: contacts.total - contacts.optedOut },
        campaigns,
        messages,
        successRate: attempted ? Math.round((messages.sent / attempted) * 1000) / 10 : null,
        deliveryRate: messages.sent ? Math.round((delivery.delivered / messages.sent) * 1000) / 10 : null,
        readRate: messages.sent ? Math.round((delivery.read / messages.sent) * 1000) / 10 : null,
        today: {
          date: day,
          sent: db.prepare("SELECT COUNT(*) n FROM messages WHERE sent_day=? AND status='sent'").get(day).n,
          dailyCap: ctx.settings.effectiveDailyCap(),
        },
        last30Days,
        topProblems: reasonsFor('1=1'),
        recentCampaigns: topCampaigns,
      };
    },

    campaign(id, campaigns) {
      const c = campaigns.get(id);
      const timeline = db
        .prepare("SELECT strftime('%Y-%m-%d %H:00', sent_at) bucket, COUNT(*) sent FROM messages WHERE campaign_id=? AND status='sent' GROUP BY bucket ORDER BY bucket")
        .all(id);
      const span = db.prepare("SELECT MIN(sent_at) first, MAX(sent_at) last FROM messages WHERE campaign_id=? AND status='sent'").get(id);
      let throughputPerMinute = null;
      if (span.first && span.last && c.counts.sent > 1) {
        const minutes = (Date.parse(`${span.last.replace(' ', 'T')}Z`) - Date.parse(`${span.first.replace(' ', 'T')}Z`)) / 60000;
        if (minutes > 0) throughputPerMinute = Math.round(((c.counts.sent - 1) / minutes) * 100) / 100;
      }
      const attempted = c.counts.sent + c.counts.failed;
      return {
        campaign: c,
        successRate: attempted ? Math.round((c.counts.sent / attempted) * 1000) / 10 : null,
        deliveryRate: c.counts.sent ? Math.round((c.counts.delivered / c.counts.sent) * 1000) / 10 : null,
        readRate: c.counts.sent ? Math.round((c.counts.read / c.counts.sent) * 1000) / 10 : null,
        throughputPerMinute,
        timeline,
        problems: reasonsFor('campaign_id = ?', [id]),
        retried: db.prepare('SELECT COUNT(*) n FROM messages WHERE campaign_id=? AND attempts > 1').get(id).n,
      };
    },
  };
}
