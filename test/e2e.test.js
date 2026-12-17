import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import Papa from 'papaparse';
import XLSX from 'xlsx';
import { createApp } from '../src/app.js';
import { MockProvider } from '../src/providers/mock.js';
import { textToTable } from '../src/utils/ocr.js';
import { findBrowser, friendlyStartError } from '../src/utils/browser.js';
import { loadConfig } from '../src/config.js';

const API_KEY = 'test-api-key-1234567890';
const rowsOf = (csv) => Papa.parse(csv.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true }).data;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

const CSV = `Student Name,Mobile Number,City
Rahul Patil,98765 43210,Amravati
Sneha Joshi,+91 90123-45678,Nagpur
Amit Deshmukh,9876500000,Akola
Karan More,12345,Pune
Rahul Patil,9876543210,Amravati
Neha Kale,9876511111,Wardha
Pooja Rane,9123456781,Latur
Vikas Gawai,9988773333,Jalna
`;

function makeConfig(dir) {
  return loadConfig({
    NODE_ENV: 'test', PROVIDER: 'mock', DATA_DIR: dir, LOG_LEVEL: 'silent', API_KEY,
    MOCK_LATENCY_MS: '0', RETRY_BACKOFF_MS: '20', MIN_DELAY_SECONDS: '0', PORT: '0',
  });
}

async function boot(dir) {
  const instance = createApp(makeConfig(dir));
  const server = await new Promise((resolve) => {
    const s = instance.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  await instance.start();
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, headers = {}) => {
    const init = { method, headers: { 'x-api-key': API_KEY, ...headers } };
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers['content-type'] = 'application/json';
    }
    const res = await fetch(base + url, init);
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : type.includes('text') ? await res.text() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, res };
  };
  return { instance, server, base, call, ctx: instance.ctx, async stop() { server.close(); await instance.close(); } };
}

async function waitFor(fn, { timeout = 15000, interval = 40 } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`Timed out waiting. Last value: ${JSON.stringify(last)}`);
}

const waitForStatus = (t, id, status) =>
  waitFor(async () => {
    const { data } = await t.call('GET', `/api/campaigns/${id}`);
    return data.status === status ? data : null;
  });

describe('Bulk WhatsApp Messenger backend, full workflow (mock provider)', () => {
  let dir;
  let t;
  let importId;
  let campaign1;

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwm-test-'));
    t = await boot(dir);
    await t.call('PUT', '/api/settings', { delayMinSec: 0, delayMaxSec: 0, batchSize: 0, dailyCap: 1000, maxAttempts: 2 });
  });
  after(async () => {
    await t.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('API key is enforced, health is public', async () => {
    const noKey = await fetch(`${t.base}/api/contacts`);
    assert.equal(noKey.status, 401);
    const health = await fetch(`${t.base}/api/health`);
    assert.equal(health.status, 200);
    const wrong = await fetch(`${t.base}/api/contacts`, { headers: { 'x-api-key': 'x'.repeat(23) } });
    assert.equal(wrong.status, 401);
  });

  test('upload CSV, auto-detect columns, preview cleaning, commit contacts', async () => {
    const form = new FormData();
    form.set('file', new Blob([CSV], { type: 'text/csv' }), 'members.csv');
    const up = await t.call('POST', '/api/imports', form);
    assert.equal(up.status, 201);
    assert.equal(up.data.rowCount, 8);
    assert.deepEqual(up.data.suggestedMapping, { name: 'Student Name', phone: 'Mobile Number' });
    importId = up.data.id;

    const prev = await t.call('POST', `/api/imports/${importId}/preview`, { mapping: up.data.suggestedMapping });
    assert.equal(prev.status, 200);
    assert.equal(prev.data.valid, 6);
    assert.equal(prev.data.invalid, 1);
    assert.equal(prev.data.duplicatesInFile, 1);
    assert.equal(prev.data.invalidSamples[0].reason, 'too_short');
    assert.equal(prev.data.validSamples[0].phone, '919876543210');

    const commit = await t.call('POST', `/api/imports/${importId}/commit`, { mapping: up.data.suggestedMapping, tags: ['Club', 'club'] });
    assert.equal(commit.data.created, 6);
    assert.equal(commit.data.invalid, 1);

    const problems = await t.call('GET', `/api/imports/${importId}/problems.csv`);
    assert.match(problems.data, /Phone number is too short/);
    assert.match(problems.data, /Duplicate of an earlier row/);

    const again = await t.call('POST', `/api/imports/${importId}/commit`, { mapping: up.data.suggestedMapping });
    assert.equal(again.data.created, 0);
    assert.equal(again.data.updated, 6);
  });

  test('Excel import handles numeric phone cells and sheet choice', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), 'Empty');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Full Name', 'WhatsApp'], ['Excel Person', 919822012345], ['Second Person', 9822012346]]), 'Data');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const form = new FormData();
    form.set('file', new Blob([buf]), 'list.xlsx');
    form.set('sheet', 'Data');
    const up = await t.call('POST', '/api/imports', form);
    assert.equal(up.status, 201);
    assert.deepEqual(up.data.sheets, ['Empty', 'Data']);
    assert.equal(up.data.suggestedMapping.phone, 'WhatsApp');
    const prev = await t.call('POST', `/api/imports/${up.data.id}/preview`, { mapping: up.data.suggestedMapping });
    assert.equal(prev.data.valid, 2);
    assert.deepEqual(prev.data.validSamples.map((s) => s.phone), ['919822012345', '919822012346']);
    await t.call('DELETE', `/api/imports/${up.data.id}`);
  });

  test('rejects unsupported and empty files', async () => {
    const bad = new FormData();
    bad.set('file', new Blob(['hello']), 'notes.docx');
    assert.equal((await t.call('POST', '/api/imports', bad)).data.error.code, 'UNSUPPORTED_FILE');
    const fakePdf = new FormData();
    fakePdf.set('file', new Blob(['hello']), 'notes.pdf');
    assert.equal((await t.call('POST', '/api/imports', fakePdf)).data.error.code, 'UNREADABLE_FILE');
    const empty = new FormData();
    empty.set('file', new Blob(['']), 'empty.csv');
    assert.equal((await t.call('POST', '/api/imports', empty)).data.error.code, 'EMPTY_FILE');
    assert.equal((await t.call('POST', '/api/imports', new FormData())).data.error.code, 'NO_FILE');
  });

  test('contacts can be read from a PDF with text and from a photo of a list', async () => {
    const fx = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url));
    const pdf = new FormData();
    pdf.set('file', new Blob([fx('list.pdf')]), 'sheet.pdf');
    const a = await t.call('POST', '/api/imports', pdf);
    assert.equal(a.status, 201);
    assert.equal(a.data.source, 'pdf');
    assert.deepEqual(a.data.headers, ['Name', 'Phone']);
    assert.deepEqual(a.data.sample.map((r) => r.Name), ['Rahul Patil', 'Sneha Joshi', 'Amit Deshmukh']);
    assert.equal(a.data.suggestedMapping.phone, 'Phone');
    const prev = await t.call('POST', `/api/imports/${a.data.id}/preview`, { mapping: a.data.suggestedMapping });
    assert.equal(prev.data.valid, 3);

    const img = new FormData();
    img.set('file', new Blob([fx('list.png')]), 'photo.png');
    const b = await t.call('POST', '/api/imports', img);
    assert.equal(b.status, 201);
    assert.equal(b.data.source, 'ocr');
    assert.match(b.data.notice, /check every number/);
    assert.equal(b.data.rowCount, 4);
    assert.deepEqual(b.data.sample.map((r) => r.Name), ['Rahul Patil', 'Sneha Joshi', 'Amit Deshmukh', 'Neha Kale']);
  });

  test('uploaded rows can be corrected or removed before importing', async () => {
    const form = new FormData();
    form.set('file', new Blob(['Name,Phone\nAsha Rao,98220 11223\nWrong Row,98220 1122\nBhavna Das,98220 11224\n']), 'fix.csv');
    const up = await t.call('POST', '/api/imports', form);
    const id = up.data.id;
    const rows = (await t.call('GET', `/api/imports/${id}/rows`)).data;
    assert.equal(rows.length, 3);
    const mapping = up.data.suggestedMapping;
    assert.equal((await t.call('POST', `/api/imports/${id}/preview`, { mapping })).data.invalid, 1);
    const patch = await t.call('PATCH', `/api/imports/${id}/rows`, { edits: [{ r: rows[1].r, values: { Phone: '98220 11225' } }, { r: rows[2].r, values: { Name: 'Bhavna D.' } }] });
    assert.equal(patch.data.rowCount, 3);
    assert.equal((await t.call('POST', `/api/imports/${id}/preview`, { mapping })).data.invalid, 0);
    const del = await t.call('PATCH', `/api/imports/${id}/rows`, { remove: [rows[0].r] });
    assert.equal(del.data.rowCount, 2);
  });

  test('contacts: search, filter by tag, create, update, bulk, export', async () => {
    const list = await t.call('GET', '/api/contacts?search=rahul');
    assert.equal(list.data.total, 1);
    assert.deepEqual(list.data.items[0].tags, ['club']);
    assert.equal(list.data.items[0].fields.city, 'Amravati');

    assert.equal((await t.call('GET', '/api/contacts?tag=club')).data.total, 6);
    const created = await t.call('POST', '/api/contacts', { name: 'Test NoCity', phone: '90000 00001', tags: ['extra'] });
    assert.equal(created.status, 201);
    assert.equal(created.data.phone, '919000000001');
    assert.equal((await t.call('POST', '/api/contacts', { name: 'Dup', phone: '9000000001' })).status, 409);
    assert.equal((await t.call('POST', '/api/contacts', { name: 'Bad', phone: '123' })).data.error.code, 'INVALID_PHONE');

    const upd = await t.call('PATCH', `/api/contacts/${created.data.id}`, { name: 'Test Renamed' });
    assert.equal(upd.data.name, 'Test Renamed');
    const bulk = await t.call('POST', '/api/contacts/bulk', { ids: [created.data.id], action: 'addTags', tags: ['vip'] });
    assert.equal(bulk.data.affected, 1);
    const tags = await t.call('GET', '/api/contacts/tags');
    assert.ok(tags.data.find((x) => x.tag === 'vip'));
    const csv = await t.call('GET', '/api/contacts/export.csv');
    assert.match(csv.data, /Rahul Patil,919876543210,club,no/);
  });

  test('templates CRUD and name uniqueness', async () => {
    const c = await t.call('POST', '/api/templates', { name: 'Event invite', body: 'Hi {name}, join us in {city}!' });
    assert.equal(c.status, 201);
    assert.deepEqual(c.data.fields, ['name', 'city']);
    assert.equal((await t.call('POST', '/api/templates', { name: 'event INVITE', body: 'x' })).status, 409);
    const u = await t.call('PUT', `/api/templates/${c.data.id}`, { body: 'Hello {name}!' });
    assert.equal(u.data.body, 'Hello {name}!');
    assert.equal((await t.call('GET', '/api/templates')).data.length, 1);
    assert.equal((await t.call('DELETE', `/api/templates/${c.data.id}`)).status, 204);
  });

  test('preview renders personalisation, spintax and warns about unknown fields', async () => {
    const body = '{{Hello|Hi}} {name|friend}, see you in {city}!';
    const p = await t.call('POST', '/api/campaigns/preview', { body, audience: { tags: ['club'] }, sampleSize: 3 });
    assert.equal(p.status, 200);
    assert.equal(p.data.audienceSize, 6);
    assert.match(p.data.samples[0].text, /^(Hello|Hi) Rahul Patil, see you in Amravati!\n\nReply STOP to opt out$/);
    assert.deepEqual(p.data.warnings.unknownPlaceholders, []);
    const bad = await t.call('POST', '/api/campaigns/preview', { body: 'Hi {name} {nickname}', audience: { all: true } });
    assert.deepEqual(bad.data.warnings.unknownPlaceholders, ['nickname']);
    const none = await t.call('POST', '/api/campaigns/preview', { body: 'Hi {name}' });
    assert.equal(none.data.samples[0].name, 'Rahul Patil');
  });

  test('campaign validation errors are clear', async () => {
    const unknown = await t.call('POST', '/api/campaigns', { name: 'x', body: 'Hi {nickname}', audience: { all: true } });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.data.error.code, 'UNKNOWN_PLACEHOLDER');
    assert.deepEqual(unknown.data.error.details.unknown, ['nickname']);
    const noAud = await t.call('POST', '/api/campaigns', { name: 'x', body: 'Hi' });
    assert.equal(noAud.data.error.code, 'VALIDATION_ERROR');
    const empty = await t.call('POST', '/api/campaigns', { name: 'x', body: 'Hi', audience: { tags: ['nobody'] } });
    assert.equal(empty.data.error.code, 'EMPTY_AUDIENCE');
    const past = await t.call('POST', '/api/campaigns', { name: 'x', body: 'Hi', audience: { all: true }, scheduledAt: new Date(Date.now() - 1000).toISOString() });
    assert.equal(past.data.error.code, 'SCHEDULE_IN_PAST');
  });

  test('send a campaign: retries temporary errors, fails permanent ones, skips missing data', async () => {
    const create = await t.call('POST', '/api/campaigns', {
      name: 'Main campaign',
      body: '{{Hello|Hi}} {name}, we are meeting in {city} this Friday.',
      variations: ['Hey {name}! Come to {city} on Friday.'],
      audience: { all: true },
      startNow: true,
    });
    assert.equal(create.status, 201);
    assert.ok(create.data.warnings.length >= 0);
    campaign1 = create.data.id;
    const done = await waitForStatus(t, campaign1, 'completed');

    assert.equal(done.counts.total, 7);
    assert.equal(done.counts.sent, 4); // Rahul, Sneha, Neha (after one retry), Pooja
    assert.equal(done.counts.failed, 2); // Amit not on WhatsApp, Vikas rejected
    assert.equal(done.counts.skipped, 1); // no city
    assert.equal(done.counts.pending, 0);
    assert.equal(done.counts.progress, 100);

    const failed = (await t.call('GET', `/api/campaigns/${campaign1}/messages?status=failed`)).data.items;
    assert.deepEqual(failed.map((m) => m.reason).sort(), ['not_on_whatsapp', 'rejected']);
    const skipped = (await t.call('GET', `/api/campaigns/${campaign1}/messages?status=skipped`)).data.items;
    assert.equal(skipped[0].reason, 'missing_field:city');
    const neha = (await t.call('GET', `/api/campaigns/${campaign1}/messages?search=Neha%20Kale`)).data.items[0];
    assert.equal(neha.status, 'sent');
    assert.equal(neha.attempts, 2);

    const outbox = t.ctx.provider.active.outbox;
    assert.equal(outbox.length, 4);
    assert.ok(outbox.every((o) => o.text.endsWith('Reply STOP to opt out')));
    assert.ok(outbox.some((o) => /^(Hello|Hi) Rahul Patil, we are meeting in Amravati this Friday\./.test(o.text)));
    assert.ok(outbox.some((o) => o.text.startsWith('Hey Sneha Joshi! Come to Nagpur on Friday.')));
    assert.ok(outbox.some((o) => o.text.startsWith('Hey Neha Kale! Come to Wardha on Friday.')));
    assert.ok(!outbox.some((o) => /Amit|Vikas|NoCity|Test Renamed/.test(o.text)));

    const act = (await t.call('GET', `/api/campaigns/${campaign1}/activity`)).data;
    assert.ok(act.some((a) => a.type === 'completed'));
    await waitFor(async () => (await t.call('GET', `/api/campaigns/${campaign1}`)).data.counts.delivered === 4);
  });

  test('duplicate campaigns are blocked unless forced; recently messaged numbers are skipped', async () => {
    const same = {
      name: 'Main campaign again',
      body: '{{Hello|Hi}} {name}, we are meeting in {city} this Friday.',
      variations: ['Hey {name}! Come to {city} on Friday.'],
      audience: { all: true },
    };
    const blocked = await t.call('POST', '/api/campaigns', same);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.error.code, 'DUPLICATE_CAMPAIGN');
    assert.equal(blocked.data.error.details.existingCampaignId, campaign1);

    const forced = await t.call('POST', '/api/campaigns', { ...same, force: true, startNow: true });
    assert.equal(forced.status, 201);
    const done = await waitForStatus(t, forced.data.id, 'completed');
    assert.equal(done.counts.sent, 0);
    const reasons = (await t.call('GET', `/api/campaigns/${forced.data.id}/messages?status=skipped`)).data.items.map((m) => m.reason);
    assert.ok(reasons.filter((r) => r === 'duplicate_recent').length >= 4);
  });

  test('retry: permanent failures are excluded unless asked for', async () => {
    const none = await t.call('POST', `/api/campaigns/${campaign1}/retry`, {});
    assert.equal(none.data.error.code, 'NOTHING_TO_RETRY');
    const retry = await t.call('POST', `/api/campaigns/${campaign1}/retry`, { includePermanent: true });
    assert.equal(retry.data.retried, 2);
    const done = await waitFor(async () => {
      const c = (await t.call('GET', `/api/campaigns/${campaign1}`)).data;
      return c.status === 'completed' && c.counts.pending === 0 ? c : null;
    });
    assert.equal(done.counts.failed, 2);
    assert.equal(done.counts.sent, 4);
  });

  test('reports: CSV, failed CSV and Excel', async () => {
    const csv = await t.call('GET', `/api/campaigns/${campaign1}/report.csv`);
    assert.equal(csv.res.headers.get('content-disposition').includes('Main_campaign-report.csv'), true);
    assert.equal(rowsOf(csv.data).length, 7);
    assert.match(csv.data, /not_on_whatsapp/);
    const onlySent = await t.call('GET', `/api/campaigns/${campaign1}/report.csv?status=sent`);
    assert.equal(rowsOf(onlySent.data).length, 4);
    const failed = await t.call('GET', `/api/campaigns/${campaign1}/failed.csv`);
    assert.match(failed.data, /failure_reason/);
    assert.equal(rowsOf(failed.data).length, 2);
    const x = await t.call('GET', `/api/campaigns/${campaign1}/report.xlsx`);
    const wb = XLSX.read(x.data, { type: 'buffer' });
    assert.deepEqual(wb.SheetNames, ['Summary', 'Messages', 'Failed']);
    assert.equal(XLSX.utils.sheet_to_json(wb.Sheets.Messages).length, 7);
    assert.equal(XLSX.utils.sheet_to_json(wb.Sheets.Failed).length, 2);
  });

  test('cancel all unfinished clears old stuck campaigns', async () => {
    const a = await t.call('POST', '/api/campaigns', { name: 'Stuck A', body: 'Slow for {name}', audience: { tags: ['club'] }, startNow: true, delayMinSec: 5, delayMaxSec: 5, force: true });
    const b = await t.call('POST', '/api/campaigns', { name: 'Stuck B', body: 'Slow two for {name}', audience: { tags: ['club'] }, startNow: true, delayMinSec: 5, delayMaxSec: 5, force: true });
    assert.equal(a.status, 201); assert.equal(b.status, 201);
    const r = await t.call('POST', '/api/campaigns/cancel-unfinished');
    assert.equal(r.status, 200);
    assert.ok(r.data.cancelled >= 2);
    for (const id of [a.data.id, b.data.id]) assert.equal((await t.call('GET', `/api/campaigns/${id}`)).data.status, 'cancelled');
    assert.equal((await t.call('POST', '/api/campaigns/cancel-unfinished')).data.cancelled, 0);
  });

  test('pause, resume and cancel', async () => {
    const c = await t.call('POST', '/api/campaigns', {
      name: 'Slow one', body: 'Slow message for {name}', audience: { tags: ['club'] }, startNow: true, delayMinSec: 0.4, delayMaxSec: 0.4,
    });
    const id = c.data.id;
    await waitFor(async () => (await t.call('GET', `/api/campaigns/${id}`)).data.counts.sent >= 1);
    const paused = await t.call('POST', `/api/campaigns/${id}/pause`);
    assert.equal(paused.data.status, 'paused');
    assert.equal((await t.call('POST', `/api/campaigns/${id}/pause`)).status, 409);
    await new Promise((r) => setTimeout(r, 600));
    const frozen = (await t.call('GET', `/api/campaigns/${id}`)).data.counts.sent;
    await new Promise((r) => setTimeout(r, 600));
    assert.equal((await t.call('GET', `/api/campaigns/${id}`)).data.counts.sent, frozen, 'no sending while paused');

    assert.equal((await t.call('POST', `/api/campaigns/${id}/resume`)).data.status, 'queued');
    await waitFor(async () => (await t.call('GET', `/api/campaigns/${id}`)).data.counts.sent > frozen);
    const cancelled = await t.call('POST', `/api/campaigns/${id}/cancel`);
    assert.equal(cancelled.data.status, 'cancelled');
    await new Promise((r) => setTimeout(r, 400));
    const final = (await t.call('GET', `/api/campaigns/${id}`)).data;
    assert.equal(final.counts.pending, 0);
    assert.ok(final.counts.skipped >= 1);
    assert.equal((await t.call('DELETE', `/api/campaigns/${id}`)).status, 204);
  });

  test('opt-out by reply: contact is blocked, pending messages skipped, confirmation sent', async () => {
    const before = t.ctx.provider.active.outbox.length;
    const r = await t.call('POST', '/api/dev/incoming', { phone: '919876543210', text: ' stop! ' });
    assert.equal(r.status, 202);
    const rahul = await waitFor(async () => {
      const x = (await t.call('GET', '/api/contacts?search=Rahul')).data.items[0];
      return x.optedOut ? x : null;
    });
    assert.equal(rahul.optOutSource, 'reply');
    await waitFor(() => t.ctx.provider.active.outbox.length > before);
    assert.match(t.ctx.provider.active.outbox.at(-1).text, /unsubscribed/);

    // an unknown number that says STOP is remembered too
    await t.call('POST', '/api/dev/incoming', { phone: '919811122233', text: 'Unsubscribe' });
    await waitFor(async () => (await t.call('GET', '/api/contacts?optedOut=true')).data.total === 2);

    // normal messages do not opt anyone out
    await t.call('POST', '/api/dev/incoming', { phone: '919822012399', text: 'Thanks, see you!' });
    await new Promise((r2) => setTimeout(r2, 100));
    assert.equal((await t.call('GET', '/api/contacts?optedOut=true')).data.total, 2);

    const c = await t.call('POST', '/api/campaigns', { name: 'After opt-out', body: 'Reminder for {name} in {city}', audience: { tags: ['club'] }, startNow: true });
    const done = await waitForStatus(t, c.data.id, 'completed');
    const skipped = (await t.call('GET', `/api/campaigns/${c.data.id}/messages?status=skipped`)).data.items;
    assert.ok(skipped.some((m) => m.name === 'Rahul Patil' && m.reason === 'opted_out'));
    assert.equal(done.counts.sent, 3);

    const back = await t.call('POST', `/api/contacts/${rahul.id}/opt-in`);
    assert.equal(back.data.optedOut, false);
  });

  test('attachments: real file type is checked, sent with the campaign', async () => {
    const fake = new FormData();
    fake.set('file', new Blob(['just text'], { type: 'image/png' }), 'evil.png');
    assert.equal((await t.call('POST', '/api/attachments', fake)).data.error.code, 'UNSUPPORTED_ATTACHMENT');

    const ok = new FormData();
    ok.set('file', new Blob([PNG], { type: 'application/octet-stream' }), 'poster.png');
    const up = await t.call('POST', '/api/attachments', ok);
    assert.equal(up.status, 201);
    assert.equal(up.data.mime, 'image/png');

    const c = await t.call('POST', '/api/campaigns', { name: 'With poster', body: 'Poster for {name}', audience: { contactIds: [1] }, attachmentId: up.data.id, startNow: true });
    assert.equal(c.data.attachment.filename, 'poster.png');
    await waitForStatus(t, c.data.id, 'completed');
    assert.ok(t.ctx.provider.active.outbox.some((o) => o.attachment === 'poster.png' && o.text.startsWith('Poster for')));
  });

  test('scheduling: a scheduled campaign starts by itself when its time comes', async () => {
    const future = new Date(Date.now() + 120000).toISOString();
    const c = await t.call('POST', '/api/campaigns', { name: 'Scheduled', body: 'Scheduled hello {name}', audience: { contactIds: [2] }, scheduledAt: future });
    assert.equal(c.data.status, 'scheduled');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal((await t.call('GET', `/api/campaigns/${c.data.id}`)).data.status, 'scheduled');
    t.ctx.db.prepare('UPDATE campaigns SET scheduled_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), c.data.id);
    t.ctx.engine.wake();
    const done = await waitForStatus(t, c.data.id, 'completed');
    assert.equal(done.counts.sent, 1);

    const d = await t.call('POST', '/api/campaigns', { name: 'Draft to schedule', body: 'Draft {name}', audience: { contactIds: [2] } });
    assert.equal(d.data.status, 'draft');
    assert.equal((await t.call('POST', `/api/campaigns/${d.data.id}/schedule`, { scheduledAt: future })).data.status, 'scheduled');
    assert.equal((await t.call('POST', `/api/campaigns/${d.data.id}/schedule`, { scheduledAt: null })).data.status, 'draft');
    const started = await t.call('POST', `/api/campaigns/${d.data.id}/start`);
    assert.equal(started.data.status, 'queued');
    await waitForStatus(t, d.data.id, 'completed');
  });

  test('daily cap and sending window pause the campaign with a clear reason', async () => {
    await t.call('PUT', '/api/settings', { dailyCap: 1 });
    const c = await t.call('POST', '/api/campaigns', { name: 'Capped', body: 'Capped for {name}', audience: { contactIds: [2, 4, 5] }, startNow: true });
    const capped = await waitFor(async () => {
      const x = (await t.call('GET', `/api/campaigns/${c.data.id}`)).data;
      return x.statusReason === 'daily_cap_reached' ? x : null;
    });
    assert.equal(capped.status, 'running');
    await t.call('PUT', '/api/settings', { dailyCap: 1000 });
    await waitForStatus(t, c.data.id, 'completed');

    const localHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }).format(new Date())) % 24;
    const start = `${String((localHour + 5) % 24).padStart(2, '0')}:00`;
    const end = `${String((localHour + 6) % 24).padStart(2, '0')}:00`;
    await t.call('PUT', '/api/settings', { sendWindow: { enabled: true, start, end } });
    const w = await t.call('POST', '/api/campaigns', { name: 'Outside hours', body: 'Window for {name}', audience: { contactIds: [2] }, startNow: true });
    const waiting = await waitFor(async () => {
      const x = (await t.call('GET', `/api/campaigns/${w.data.id}`)).data;
      return x.statusReason === 'outside_send_window' ? x : null;
    });
    assert.equal(waiting.counts.sent, 0);
    await t.call('PUT', '/api/settings', { sendWindow: { enabled: false, start: '09:00', end: '21:00' } });
    await waitForStatus(t, w.data.id, 'completed');
  });

  test('consecutive failures auto-pause the campaign to protect the account', async () => {
    const bad = [];
    for (let i = 0; i < 4; i++) {
      const r = await t.call('POST', '/api/contacts', { name: `Flaky ${i}`, phone: `91${i}0002222`, tags: ['flaky'] });
      bad.push(r.data.id);
    }
    await t.call('PUT', '/api/settings', { maxConsecutiveFailures: 3, maxAttempts: 1 });
    const c = await t.call('POST', '/api/campaigns', { name: 'Flaky run', body: 'Flaky {name}', audience: { tags: ['flaky'] }, startNow: true });
    const paused = await waitForStatus(t, c.data.id, 'paused');
    assert.equal(paused.statusReason, 'too_many_consecutive_failures');
    assert.equal(paused.counts.failed, 3);
    assert.equal(paused.counts.pending, 1);
    await t.call('PUT', '/api/settings', { maxConsecutiveFailures: 5, maxAttempts: 2 });
  });

  test('duplicate a campaign as a draft, delete rules', async () => {
    const copy = await t.call('POST', `/api/campaigns/${campaign1}/duplicate`);
    assert.equal(copy.status, 201);
    assert.equal(copy.data.status, 'draft');
    assert.equal(copy.data.name, 'Main campaign (copy)');
    assert.equal(copy.data.counts.total, 7);
    assert.equal((await t.call('DELETE', `/api/campaigns/${copy.data.id}`)).status, 204);
    assert.equal((await t.call('GET', `/api/campaigns/${copy.data.id}`)).status, 404);
  });

  test('analytics: overview and per-campaign', async () => {
    const o = await t.call('GET', '/api/analytics/overview');
    assert.equal(o.status, 200);
    assert.ok(o.data.messages.sent >= 10);
    assert.equal(o.data.last30Days.length, 30);
    assert.ok(o.data.last30Days.at(-1).sent >= 10);
    assert.ok(o.data.successRate > 0 && o.data.successRate <= 100);
    assert.ok(o.data.topProblems.some((p) => p.reason === 'not_on_whatsapp'));
    assert.equal(o.data.contacts.optedOut, 1);

    const a = await t.call('GET', `/api/analytics/campaigns/${campaign1}`);
    assert.equal(a.data.campaign.id, campaign1);
    assert.equal(a.data.deliveryRate, 100);
    assert.ok(a.data.timeline.length >= 1);
    assert.equal(a.data.retried, 1);
  });

  test('settings validation', async () => {
    const bad = await t.call('PUT', '/api/settings', { delayMinSec: 30, delayMaxSec: 10 });
    assert.equal(bad.status, 400);
    const bad2 = await t.call('PUT', '/api/settings', { sendWindow: { enabled: true, start: '9am', end: '21:00' } });
    assert.equal(bad2.status, 400);
    const ok = await t.call('PUT', '/api/settings', { fallbackName: 'friend' });
    assert.equal(ok.data.fallbackName, 'friend');
    await t.call('PUT', '/api/settings', { fallbackName: 'there' });
  });

  test('live events stream (SSE) works and the status endpoint reports health', async () => {
    const ctrl = new AbortController();
    const res = await fetch(`${t.base}/api/events?key=${API_KEY}`, { signal: ctrl.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    const reader = res.body.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /event: snapshot/);
    ctrl.abort();
    const s = await t.call('GET', '/api/status');
    assert.equal(s.data.whatsapp.state, 'ready');
    assert.equal(s.data.engine.running, true);
  });

  test('unknown routes and bad JSON return clean errors', async () => {
    assert.equal((await t.call('GET', '/api/nope')).data.error.code, 'NOT_FOUND');
    const res = await fetch(`${t.base}/api/templates`, { method: 'POST', headers: { 'x-api-key': API_KEY, 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'INVALID_JSON');
    assert.equal((await t.call('GET', '/api/campaigns/abc')).data.error.code, 'INVALID_ID');
  });
});

describe('Restart safety', () => {
  test('a message caught mid-send is never re-sent silently, running campaigns come back paused', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwm-restart-'));
    let t = await boot(dir);
    await t.call('PUT', '/api/settings', { delayMinSec: 0, delayMaxSec: 0, batchSize: 0 });
    await t.call('POST', '/api/contacts', { name: 'A', phone: '9822000001' });
    await t.call('POST', '/api/contacts', { name: 'B', phone: '9822000002' });
    const c = await t.call('POST', '/api/campaigns', { name: 'Crash test', body: 'Hi {name}', audience: { all: true } });
    // simulate a crash: campaign running, one message stuck in "sending"
    await t.ctx.engine.stop();
    t.ctx.db.prepare("UPDATE campaigns SET status='running' WHERE id=?").run(c.data.id);
    t.ctx.db.prepare("UPDATE messages SET status='sending', attempts=1 WHERE campaign_id=? AND name='A'").run(c.data.id);
    await t.stop();

    t = await boot(dir);
    const after = (await t.call('GET', `/api/campaigns/${c.data.id}`)).data;
    assert.equal(after.status, 'paused');
    assert.equal(after.statusReason, 'server_restarted');
    assert.equal(after.counts.failed, 1);
    assert.equal(after.counts.pending, 1);
    const msgs = (await t.call('GET', `/api/campaigns/${c.data.id}/messages?status=failed`)).data.items;
    assert.equal(msgs[0].reason, 'interrupted');
    assert.equal(t.ctx.provider.active.outbox.length, 0, 'nothing was re-sent on startup');

    await t.call('POST', `/api/campaigns/${c.data.id}/resume`);
    const done = await waitForStatus(t, c.data.id, 'completed');
    assert.equal(done.counts.sent, 1);
    assert.equal(done.counts.failed, 1);
    // interrupted messages are only retried when explicitly requested
    assert.equal((await t.call('POST', `/api/campaigns/${c.data.id}/retry`, {})).data.error.code, 'NOTHING_TO_RETRY');
    assert.equal((await t.call('POST', `/api/campaigns/${c.data.id}/retry`, { includeInterrupted: true })).data.retried, 1);
    await t.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Configuration safety', () => {
  test('production refuses to start without an API key, cloud needs credentials', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production', API_KEY: '', DATA_DIR: os.tmpdir() }), /API_KEY is required/);
    assert.throws(() => loadConfig({ NODE_ENV: 'test', API_KEY: 'short', DATA_DIR: os.tmpdir() }), /at least 16/);
    assert.throws(() => loadConfig({ NODE_ENV: 'test', PROVIDER: 'cloud', DATA_DIR: os.tmpdir() }), /CLOUD_TOKEN/);
  });
});

describe('Reading contact lists from text (PDF / photo)', () => {
  test('splits name, college and phone, drops a garbled email', () => {
    const rows = textToTable([
      '2\tMeera Suresh Kulkarni i gmaiLcom Riverdale College Of Engineering Technology Yavatmal\t+919000012345',
      '3 Sneha Joshi sneha.j@gmail.com Sipna College of Engineering Amravati 9012345678',
      '4. Amit Deshmukh   98765 43210',
      'Sr No   Name   Email   College   Mobile',
    ].join('\n'));
    assert.deepEqual(rows[0], ['Name', 'College', 'Phone']);
    assert.deepEqual(rows[1], ['Meera Suresh Kulkarni', 'Riverdale College Of Engineering Technology Yavatmal', '+919000012345']);
    assert.deepEqual(rows[2], ['Sneha Joshi', 'Sipna College of Engineering Amravati', '9012345678']);
    assert.deepEqual(rows[3], ['Amit Deshmukh', '', '9876543210']);
    assert.equal(rows.length, 4);
  });
  test('plain name and phone lists keep just two columns', () => {
    assert.deepEqual(textToTable('1. Rahul Patil   98765 43210'), [['Name', 'Phone'], ['Rahul Patil', '9876543210']]);
  });
});

describe('Privacy', () => {
  let dir;
  let t;
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwm-privacy-'));
    t = await boot(dir);
    await t.call('POST', '/api/contacts', { name: 'Asha Rao', phone: '9822011223' });
    const form = new FormData();
    form.set('file', new Blob(['Name,Phone\nAsha Rao,98220 11223\n']), 'list.csv');
    await t.call('POST', '/api/imports', form);
  });
  after(async () => {
    await t.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('the report is honest and API responses are never cached', async () => {
    const r = await t.call('GET', '/api/privacy');
    assert.equal(r.status, 200);
    assert.equal(r.data.stored.contacts, 1);
    assert.equal(r.data.stored.importedFiles, 1);
    assert.equal(r.data.protection.onlyThisComputer, true);
    assert.equal(r.data.protection.passwordSet, true);
    assert.match(r.data.leavesYourComputer[0], /Nothing/);
    assert.match(r.res.headers.get('cache-control'), /no-store/);
  });

  test('erasing needs the word DELETE and then really removes the data', async () => {
    assert.equal((await t.call('POST', '/api/privacy/erase', { what: 'contacts' })).status, 400);
    assert.equal((await t.call('POST', '/api/privacy/erase', { what: 'nonsense', confirm: 'DELETE' })).status, 400);
    assert.equal((await t.call('POST', '/api/privacy/erase', { what: 'imports', confirm: 'DELETE' })).status, 200);
    assert.equal((await t.call('GET', '/api/privacy')).data.stored.importedFiles, 0);
    assert.equal((await t.call('GET', '/api/privacy')).data.stored.contacts, 1);
    const all = await t.call('POST', '/api/privacy/erase', { what: 'everything', confirm: 'DELETE' });
    assert.equal(all.status, 200);
    const after = (await t.call('GET', '/api/privacy')).data.stored;
    assert.equal(after.contacts, 0);
    assert.equal(after.messages, 0);
    assert.equal((await t.call('GET', '/api/contacts')).data.total, 0);
  });
});

describe('Account-safety defaults', () => {
  test('warm-up starts at 10 a day and grows by 5 each day', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwm-warm-'));
    const t = await boot(dir);
    await t.call('PUT', '/api/settings', { warmUp: true, dailyCap: 30 });
    assert.equal(t.ctx.settings.effectiveDailyCap(), 10);
    const sent = (day) => t.ctx.db.prepare("INSERT INTO campaigns(name, body, content_hash) VALUES('x','x','h')").run() && t.ctx.db.prepare("INSERT INTO messages(campaign_id, phone, text, body_hash, status, sent_day) VALUES(1,'919800000001','x','h','sent',?)").run(day);
    const today = new Date().toISOString().slice(0, 10);
    const back = (n) => new Date(Date.parse(today) - n * 86_400_000).toISOString().slice(0, 10);
    t.ctx.today = () => today;
    sent(back(0));
    assert.equal(t.ctx.settings.effectiveDailyCap(), 10);
    t.ctx.db.prepare('DELETE FROM messages').run();
    sent(back(2));
    assert.equal(t.ctx.settings.effectiveDailyCap(), 20);
    t.ctx.db.prepare('DELETE FROM messages').run();
    sent(back(9));
    assert.equal(t.ctx.settings.effectiveDailyCap(), 30, 'never above the daily limit');
    await t.call('PUT', '/api/settings', { warmUp: false });
    assert.equal(t.ctx.settings.effectiveDailyCap(), 30);
    await t.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('a campaign pauses by itself when several numbers in a row are not on WhatsApp', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwm-unreg-'));
    const t = await boot(dir);
    await t.call('PUT', '/api/settings', { delayMinSec: 0, delayMaxSec: 0, batchSize: 0, maxUnregisteredInRow: 3, maxConsecutiveFailures: 50 });
    for (const p of ['9811110000', '9811120000', '9811130000', '9811140000']) await t.call('POST', '/api/contacts', { name: p, phone: p });
    const c = await t.call('POST', '/api/campaigns', { name: 'Bad list', body: 'Hi', audience: { all: true } });
    await t.call('POST', `/api/campaigns/${c.data.id}/start`);
    const paused = await waitForStatus(t, c.data.id, 'paused');
    assert.equal(paused.statusReason, 'many_numbers_not_on_whatsapp');
    assert.equal(paused.counts.failed, 3);
    assert.equal(paused.counts.pending, 1);
    await t.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Saving contacts before messaging', () => {
  test('numbers are saved on the phone first, only when the setting is on', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwm-save-'));
    const t = await boot(dir);
    await t.call('PUT', '/api/settings', { delayMinSec: 0, delayMaxSec: 0, batchSize: 0 });
    await t.call('POST', '/api/contacts', { name: 'Asha Rao', phone: '9822011223' });
    const run = async (name) => {
      const c = await t.call('POST', '/api/campaigns', { name, body: `Hi ${name}`, audience: { all: true } });
      await t.call('POST', `/api/campaigns/${c.data.id}/start`);
      await waitForStatus(t, c.data.id, 'completed');
    };
    await run('one');
    assert.equal(t.ctx.provider.active.savedContacts, undefined, 'off by default');
    await t.call('PUT', '/api/settings', { saveContacts: true });
    await run('two');
    assert.deepEqual(t.ctx.provider.active.savedContacts, [{ phone: '919822011223', name: 'Asha Rao' }]);
    await t.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Phone contacts in one go', () => {
  test('saves everyone at once, leaves numbers the phone already has, and removes only what it saved', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwm-phonebook-'));
    const t = await boot(dir);
    for (const [n, p] of [['Asha', '9822011223'], ['Bhavna', '9822011224'], ['Old friend', '9822015555']]) await t.call('POST', '/api/contacts', { name: n, phone: p });
    const done = () => waitFor(async () => { const s = (await t.call('GET', '/api/phonebook')).data; return s.running ? null : s; });

    assert.equal((await t.call('POST', '/api/phonebook/save', {})).data.total, 3);
    let s = await done();
    assert.equal(s.changed, 2);
    assert.equal(s.skipped, 1, 'the phone already had one');
    assert.equal(s.onPhone, 2);
    assert.deepEqual(t.ctx.provider.active.savedContacts.map((c) => c.name).sort(), ['Asha', 'Bhavna']);

    assert.equal((await t.call('POST', '/api/phonebook/remove', {})).data.total, 2);
    s = await done();
    assert.equal(s.onPhone, 0);
    assert.deepEqual(t.ctx.provider.active.deletedContacts.sort(), ['919822011223', '919822011224']);
    assert.ok(!t.ctx.provider.active.deletedContacts.includes('919822015555'), 'a number the phone already had is never removed');
    assert.equal((await t.call('POST', '/api/phonebook/remove', {})).data.error.code, 'NOTHING_TO_DO');
    await t.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Switching between demo and real mode in the app', () => {
  test('switch, remember the choice, and refuse while a campaign is waiting', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwm-mode-'));
    // a stand-in for the real provider, so the test never opens WhatsApp or Chrome
    const factory = (ctx, name) => {
      const p = new MockProvider(ctx);
      if (name === 'webjs') p.name = 'webjs';
      return p;
    };
    const open = async () => {
      const instance = createApp(makeConfig(dir), { providerFactory: factory });
      const server = await new Promise((r) => { const s = instance.app.listen(0, '127.0.0.1', () => r(s)); });
      await instance.start();
      const base = `http://127.0.0.1:${server.address().port}`;
      const call = async (method, url, body) => {
        const res = await fetch(base + url, { method, headers: { 'x-api-key': API_KEY, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
        return { status: res.status, data: await res.json() };
      };
      return { instance, call, async stop() { server.close(); await instance.close(); } };
    };

    let t = await open();
    assert.equal((await t.call('GET', '/api/mode')).data.mode, 'demo');
    assert.equal((await t.call('POST', '/api/mode', { mode: 'real' })).data.error.code, 'CONFIRM_REQUIRED');
    assert.equal((await t.call('POST', '/api/mode', { mode: 'banana' })).status, 400);

    const real = await t.call('POST', '/api/mode', { mode: 'real', confirm: true });
    assert.equal(real.data.mode, 'real');
    const st = (await t.call('GET', '/api/status')).data;
    assert.equal(st.whatsapp.provider, 'webjs');
    assert.equal(st.mode.mode, 'real');
    assert.ok(st.settings.dailyCap <= 30, 'real WhatsApp keeps the strict daily limit');
    assert.equal(st.settings.sendWindow.enabled, true, 'real WhatsApp keeps daytime-only sending');
    assert.equal((await t.call('POST', '/api/dev/incoming', { phone: '919999999999', text: 'x' })).status, 404, 'demo helpers are off in real mode');
    await t.stop();

    // the choice survives a restart
    t = await open();
    assert.equal((await t.call('GET', '/api/mode')).data.mode, 'real');

    // contacts so a campaign can be created, then a scheduled one blocks switching
    await t.call('POST', '/api/contacts', { name: 'Test One', phone: '+919000012345' });
    const sched = await t.call('POST', '/api/campaigns', { name: 'Later', body: 'Hi {name}', audience: { all: true }, scheduledAt: new Date(Date.now() + 3600_000).toISOString() });
    assert.equal(sched.status, 201, JSON.stringify(sched.data));
    const locked = await t.call('POST', '/api/mode', { mode: 'demo' });
    assert.equal(locked.data.error.code, 'MODE_LOCKED');
    assert.equal((await t.call('GET', '/api/mode')).data.mode, 'real');
    await t.call('POST', `/api/campaigns/${sched.data.id}/cancel`);
    assert.equal((await t.call('POST', '/api/mode', { mode: 'demo' })).data.mode, 'demo');
    assert.equal((await t.call('GET', '/api/status')).data.whatsapp.provider, 'mock');
    await t.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Guessing the key is blocked', () => {
  test('too many wrong keys lock the address out, the right key still works before that', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwm-lock-'));
    const t = await boot(dir);
    assert.equal((await t.call('GET', '/api/status')).status, 200);
    for (let i = 0; i < 15; i++) assert.equal((await t.call('GET', '/api/status', undefined, { 'x-api-key': `wrong-key-number-${i}-xxxx` })).status, 401);
    const locked = await t.call('GET', '/api/status');
    assert.equal(locked.status, 429);
    assert.equal(locked.data.error.code, 'TOO_MANY_ATTEMPTS');
    await t.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('A hanging step cannot freeze sending', () => {
  test('withTimeout gives up, and the test-send route answers in demo mode', async () => {
    const { withTimeout, classifyError } = await import('../src/services/engine.js');
    await assert.rejects(withTimeout(new Promise(() => {}), 50, 'Sending the message'), /timed out after/);
    assert.equal(await withTimeout(Promise.resolve(7), 1000, 'x'), 7);
    assert.equal(classifyError(new Error('Sending the message timed out after 120 seconds')).transient, true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwm-test-'));
    const t = await boot(dir);
    const r = await t.call('POST', '/api/whatsapp/test');
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    await t.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Finding the browser', () => {
  test('returns nothing when no browser is installed in the usual places', () => {
    assert.equal(findBrowser({ PROGRAMFILES: 'Z:\\nope', 'PROGRAMFILES(X86)': 'Z:\\nope', LOCALAPPDATA: 'Z:\\nope' }, 'win32'), undefined);
  });
  test('start-up errors are explained in plain words', () => {
    assert.match(friendlyStartError(new Error('Could not find Chrome (ver. 146.0.7680.31). This can occur if either')), /Install Google Chrome/);
    assert.match(friendlyStartError(new Error('The browser is already running for C:\\x')), /hidden Chrome/);
    assert.equal(friendlyStartError(new Error('boom')), 'boom');
  });
});
