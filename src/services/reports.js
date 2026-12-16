import XLSX from 'xlsx';
import { toCsv, safeCell } from '../utils/csv.js';
import { badRequest } from '../utils/http.js';
import { iso } from '../utils/time.js';

const COLUMNS = ['name', 'phone', 'status', 'reason', 'error', 'attempts', 'delivery', 'sent_at', 'message'];

export function createReportsService(ctx) {
  const { db } = ctx;

  function rows(campaignId, status) {
    const where = status ? 'AND status = ?' : '';
    const params = status ? [campaignId, status] : [campaignId];
    return db
      .prepare(`SELECT name, phone, status, reason, error, attempts, delivery, sent_at, text FROM messages WHERE campaign_id=? ${where} ORDER BY id`)
      .all(...params)
      .map((m) => ({
        name: m.name,
        phone: m.phone,
        status: m.status,
        reason: m.reason ?? '',
        error: m.error ?? '',
        attempts: m.attempts,
        delivery: m.delivery ?? '',
        sent_at: iso(m.sent_at) ?? '',
        message: m.text,
      }));
  }

  return {
    csv(campaignId, status) {
      if (status && !['pending', 'sent', 'failed', 'skipped'].includes(status)) throw badRequest('INVALID_STATUS', 'Unknown status filter');
      return toCsv(rows(campaignId, status), COLUMNS);
    },

    /** The failed list in the same shape as an import file, so it can be fixed and uploaded again. */
    failedCsv(campaignId) {
      const failed = rows(campaignId, 'failed').map((r) => ({ name: r.name, phone: r.phone, failure_reason: r.reason, details: r.error }));
      return toCsv(failed, ['name', 'phone', 'failure_reason', 'details']);
    },

    xlsx(campaignId, campaign, counts) {
      const wb = XLSX.utils.book_new();
      const summary = [
        ['Campaign', safeCell(campaign.name)],
        ['Status', campaign.status],
        ['Created', campaign.createdAt],
        ['Started', campaign.startedAt ?? ''],
        ['Finished', campaign.finishedAt ?? ''],
        ['Total contacts', counts.total],
        ['Sent', counts.sent],
        ['Failed', counts.failed],
        ['Skipped', counts.skipped],
        ['Pending', counts.pending],
        ['Delivered', counts.delivered],
        ['Read', counts.read],
        ['Message', safeCell(campaign.body)],
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), 'Summary');
      const toSheet = (list) =>
        XLSX.utils.json_to_sheet(
          list.map((r) => Object.fromEntries(COLUMNS.map((c) => [c, typeof r[c] === 'string' ? safeCell(r[c]) : r[c]]))),
          { header: COLUMNS },
        );
      XLSX.utils.book_append_sheet(wb, toSheet(rows(campaignId)), 'Messages');
      XLSX.utils.book_append_sheet(wb, toSheet(rows(campaignId, 'failed')), 'Failed');
      return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    },
  };
}
