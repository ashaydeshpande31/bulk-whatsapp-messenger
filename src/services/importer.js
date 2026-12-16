import crypto from 'node:crypto';
import path from 'node:path';
import Papa from 'papaparse';
import XLSX from 'xlsx';
import { z } from 'zod';
import { parseJson } from '../db/index.js';
import { cleanPhone, normalizeRaw, REASON_TEXT } from '../utils/phone.js';
import { normKey } from '../utils/template.js';
import { badRequest, notFound, parse } from '../utils/http.js';
import { toCsv } from '../utils/csv.js';
import { mergeReads, readImage, readPdf, shutdownOcr, textToTable } from '../utils/ocr.js';

const NAME_HINTS = ['name', 'full name', 'fullname', 'student name', 'contact name', 'customer name', 'first name', 'person'];
const PHONE_HINTS = [
  'phone', 'mobile', 'mobile number', 'phone number', 'whatsapp', 'whatsapp number', 'contact', 'contact number',
  'number', 'mob', 'mobile no', 'mob no', 'cell', 'cellphone', 'tel', 'telephone',
];
const looksLikeImage = (b) =>
  (b[0] === 0xff && b[1] === 0xd8) || b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) || (b[0] === 0x42 && b[1] === 0x4d);
const lower = (h) => String(h).toLowerCase().replace(/[_\-.]/g, ' ').replace(/\s+/g, ' ').trim();

const cellToValue = (c) => {
  if (c === undefined || c === null) return '';
  if (c instanceof Date) return Number.isNaN(c.getTime()) ? '' : c.toISOString().slice(0, 10);
  if (typeof c === 'number') return Number.isInteger(c) ? c.toFixed(0) : String(c);
  return String(c).trim();
};

function matrixToTable(matrix) {
  const first = matrix.findIndex((r) => r.some((c) => String(c ?? '').trim() !== ''));
  if (first < 0) throw badRequest('EMPTY_FILE', 'The file has no data');
  const used = new Map();
  const headers = matrix[first].map((c, i) => {
    const base = String(c ?? '').trim() || `Column ${i + 1}`;
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n ? `${base} (${n + 1})` : base;
  });
  const rows = [];
  for (let r = first + 1; r < matrix.length; r++) {
    const line = matrix[r];
    if (!line.some((c) => String(c ?? '').trim() !== '')) continue;
    const values = {};
    headers.forEach((h, i) => {
      values[h] = cellToValue(line[i]);
    });
    rows.push({ _r: r + 1, values });
  }
  if (!rows.length) throw badRequest('EMPTY_FILE', 'The file has a header row but no data rows');
  return { headers, rows };
}

const MappingSchema = z.object({
  name: z.string().nullable().optional(),
  phone: z.string().min(1, 'Choose the phone number column'),
  fields: z.array(z.string()).optional(),
});

const RowsPatch = z.object({
  edits: z.array(z.object({ r: z.number().int(), values: z.record(z.string(), z.string().max(500)) })).max(5000).default([]),
  remove: z.array(z.number().int()).max(5000).default([]),
});

const CommitSchema = z.object({
  mapping: MappingSchema,
  defaultCountry: z.string().length(2).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).default([]),
  updateExisting: z.boolean().default(true),
});

export function createImporterService(ctx) {
  const { db, config, settings } = ctx;

  function load(id) {
    const row = db.prepare('SELECT * FROM imports WHERE id = ?').get(id);
    if (!row) throw notFound('Import');
    return { ...row, headers: parseJson(row.headers, []), rows: parseJson(row.rows, []) };
  }

  function suggestMapping(headers, rows, country) {
    let phone = headers.find((h) => PHONE_HINTS.includes(lower(h))) ?? headers.find((h) => PHONE_HINTS.some((p) => lower(h).includes(p)));
    if (!phone) {
      const sample = rows.slice(0, 50);
      let best = null;
      let bestScore = 0;
      for (const h of headers) {
        const ok = sample.filter((r) => cleanPhone(r.values[h], country).ok).length;
        const score = sample.length ? ok / sample.length : 0;
        if (score > bestScore) [best, bestScore] = [h, score];
      }
      if (bestScore >= 0.6) phone = best;
    }
    const name =
      headers.find((h) => NAME_HINTS.includes(lower(h))) ?? headers.find((h) => h !== phone && /name/.test(lower(h))) ?? null;
    return { name, phone: phone ?? null };
  }

  function evaluate(imp, mapping, country) {
    for (const col of [mapping.phone, mapping.name, ...(mapping.fields ?? [])].filter(Boolean)) {
      if (!imp.headers.includes(col)) throw badRequest('UNKNOWN_COLUMN', `Column "${col}" does not exist in this file`, { headers: imp.headers });
    }
    const extra = mapping.fields ?? imp.headers.filter((h) => h !== mapping.phone && h !== mapping.name);
    const existing = new Map(db.prepare('SELECT phone, opted_out FROM contacts').all().map((r) => [r.phone, r.opted_out === 1]));
    const valid = [];
    const invalid = [];
    const duplicates = [];
    const seen = new Set();
    for (const row of imp.rows) {
      const name = mapping.name ? String(row.values[mapping.name] ?? '').trim() : '';
      const res = cleanPhone(row.values[mapping.phone], country);
      if (!res.ok) {
        invalid.push({ row: row._r, name, phone: normalizeRaw(row.values[mapping.phone]), reason: res.reason });
        continue;
      }
      if (seen.has(res.phone)) {
        duplicates.push({ row: row._r, name, phone: res.phone });
        continue;
      }
      seen.add(res.phone);
      const fields = {};
      for (const col of extra) {
        const v = row.values[col];
        if (v !== '' && v !== undefined) fields[normKey(col)] = v;
      }
      valid.push({ row: row._r, name, phone: res.phone, fields, isNew: !existing.has(res.phone), optedOut: existing.get(res.phone) === true });
    }
    return { valid, invalid, duplicates };
  }

  const summarize = ({ valid, invalid, duplicates }, total) => ({
    totalRows: total,
    valid: valid.length,
    newContacts: valid.filter((v) => v.isNew).length,
    existingContacts: valid.filter((v) => !v.isNew).length,
    optedOutExisting: valid.filter((v) => v.optedOut).length,
    invalid: invalid.length,
    duplicatesInFile: duplicates.length,
  });

  return {
    /** Step 1: upload a CSV/XLSX, get its columns and a suggested mapping. Nothing is saved to contacts yet. */
    async create(file, { sheet, defaultCountry } = {}) {
      if (!file) throw badRequest('NO_FILE', 'Attach a file in the "file" field');
      const ext = path.extname(file.originalname).toLowerCase();
      let matrix;
      let sheets = null;
      let chosen = null;
      let source = 'file';
      let notice = null;
      let uncertain = [];
      if (['.png', '.jpg', '.jpeg', '.bmp'].includes(ext)) {
        if (!looksLikeImage(file.buffer)) throw badRequest('UNREADABLE_FILE', 'This does not look like a real image. Is the file damaged?');
        let read;
        try {
          read = await readImage(file.buffer, path.join(config.DATA_DIR, 'ocr-cache'));
        } catch (err) {
          ctx.logger.error({ err }, 'Reading text from image failed');
          throw badRequest('OCR_FAILED', 'The text in this picture could not be read. Try a sharper, straighter photo.');
        }
        const merged = mergeReads(read);
        matrix = merged.matrix;
        if (matrix.length < 2) throw badRequest('NO_NUMBERS_FOUND', 'No phone numbers were found in this picture. Use a clear, straight photo with one person per line.');
        source = 'ocr';
        uncertain = merged.uncertain;
        notice = `Numbers were read from the picture automatically (${merged.confidence}% confidence). Reading can make mistakes, so check every number${uncertain.length ? `. ${uncertain.length} row(s) are marked because the readings disagreed` : ''}.`;
      } else if (ext === '.pdf') {
        if (file.buffer.subarray(0, 5).toString() !== '%PDF-') throw badRequest('UNREADABLE_FILE', 'This does not look like a real PDF.');
        const text = await readPdf(file.buffer);
        matrix = textToTable(text);
        if (matrix.length < 2) {
          throw badRequest('NO_NUMBERS_FOUND', text.trim()
            ? 'No phone numbers were found in this PDF.'
            : 'This PDF has no selectable text, so it is probably a scan. Take a screenshot or photo of the page and upload that picture instead.');
        }
        source = 'pdf';
        notice = 'Numbers were taken from the text in the PDF. Check that each name matches its number before sending.';
      } else if (['.csv', '.tsv', '.txt'].includes(ext)) {
        const text = file.buffer.toString('utf8').replace(/^﻿/, '');
        matrix = Papa.parse(text, { skipEmptyLines: 'greedy' }).data;
      } else if (['.xlsx', '.xls', '.xlsm', '.ods'].includes(ext)) {
        let wb;
        try {
          wb = XLSX.read(file.buffer, { type: 'buffer', cellDates: true });
        } catch {
          throw badRequest('UNREADABLE_FILE', 'This spreadsheet could not be read. Is the file damaged or password protected?');
        }
        sheets = wb.SheetNames;
        chosen = sheet && sheets.includes(sheet) ? sheet : sheets[0];
        matrix = XLSX.utils.sheet_to_json(wb.Sheets[chosen], { header: 1, raw: true, defval: '' });
      } else {
        throw badRequest('UNSUPPORTED_FILE', 'Upload a .csv, .xlsx or .xls file, a PDF, or a picture (.png, .jpg) of your list');
      }
      const table = matrixToTable(matrix);
      if (table.rows.length > config.MAX_IMPORT_ROWS) {
        throw badRequest('TOO_MANY_ROWS', `This file has ${table.rows.length} rows. The limit is ${config.MAX_IMPORT_ROWS}.`);
      }
      const id = crypto.randomUUID();
      db.prepare('INSERT INTO imports(id, filename, sheet, headers, rows, row_count) VALUES(?,?,?,?,?,?)').run(
        id,
        file.originalname.slice(0, 200),
        chosen,
        JSON.stringify(table.headers),
        JSON.stringify(table.rows),
        table.rows.length,
      );
      const country = (defaultCountry ?? settings.get().defaultCountry).toUpperCase();
      return {
        id,
        filename: file.originalname,
        sheets,
        sheet: chosen,
        source,
        notice,
        uncertain,
        headers: table.headers,
        rowCount: table.rows.length,
        suggestedMapping: suggestMapping(table.headers, table.rows, country),
        sample: table.rows.slice(0, 15).map((r) => r.values),
      };
    },

    get(id) {
      const imp = load(id);
      return {
        id: imp.id,
        filename: imp.filename,
        sheet: imp.sheet,
        headers: imp.headers,
        rowCount: imp.row_count,
        mapping: parseJson(imp.mapping, null),
        summary: parseJson(imp.summary, null),
      };
    },

    /** The rows of an upload, so mistakes made when reading a picture or PDF can be corrected by hand. */
    rows(id) {
      return load(id).rows.slice(0, 2000).map((r) => ({ r: r._r, values: r.values }));
    },

    /** Fix cells or remove rows of an upload before it is imported. */
    updateRows(id, body) {
      const imp = load(id);
      const { edits, remove } = parse(RowsPatch, body);
      const byRow = new Map(imp.rows.map((r) => [r._r, r]));
      for (const e of edits) {
        const row = byRow.get(e.r);
        if (!row) continue;
        for (const [k, v] of Object.entries(e.values)) if (imp.headers.includes(k)) row.values[k] = v.trim();
      }
      const drop = new Set(remove);
      const rows = imp.rows.filter((r) => !drop.has(r._r));
      if (!rows.length) throw badRequest('EMPTY_FILE', 'At least one row must remain');
      db.prepare('UPDATE imports SET rows=?, row_count=? WHERE id=?').run(JSON.stringify(rows), rows.length, id);
      return { rowCount: rows.length };
    },

    /** Step 2: dry run with a column mapping, shows exactly what would be imported. */
    preview(id, mappingInput, defaultCountry) {
      const imp = load(id);
      const mapping = parse(MappingSchema, mappingInput);
      const country = (defaultCountry ?? settings.get().defaultCountry).toUpperCase();
      const result = evaluate(imp, mapping, country);
      return {
        ...summarize(result, imp.rows.length),
        validSamples: result.valid.slice(0, 20).map(({ row, name, phone, isNew }) => ({ row, name, phone, isNew })),
        invalidSamples: result.invalid.slice(0, 50).map((r) => ({ ...r, problem: REASON_TEXT[r.reason] })),
        duplicateSamples: result.duplicates.slice(0, 20),
      };
    },

    /** Step 3: save the valid contacts (new ones created, existing ones updated). */
    commit(id, body) {
      const imp = load(id);
      const { mapping, defaultCountry, tags, updateExisting } = parse(CommitSchema, body);
      const country = (defaultCountry ?? settings.get().defaultCountry).toUpperCase();
      const result = evaluate(imp, mapping, country);
      const cleanTags = [...new Set(tags.map((t) => t.toLowerCase()))];

      const getByPhone = db.prepare('SELECT * FROM contacts WHERE phone = ?');
      const insert = db.prepare('INSERT INTO contacts(name, phone, tags, fields) VALUES(?,?,?,?)');
      const update = db.prepare("UPDATE contacts SET name=?, tags=?, fields=?, updated_at=datetime('now') WHERE id=?");
      const link = db.prepare('INSERT OR IGNORE INTO import_contacts(import_id, contact_id) VALUES(?,?)');
      let created = 0;
      let updated = 0;
      let unchanged = 0;

      db.transaction(() => {
        for (const v of result.valid) {
          const old = getByPhone.get(v.phone);
          let contactId;
          if (!old) {
            contactId = insert.run(v.name, v.phone, JSON.stringify(cleanTags), JSON.stringify(v.fields)).lastInsertRowid;
            created++;
          } else if (updateExisting) {
            contactId = old.id;
            const tagSet = [...new Set([...parseJson(old.tags, []), ...cleanTags])];
            const fields = { ...parseJson(old.fields, {}), ...v.fields };
            update.run(v.name || old.name, JSON.stringify(tagSet), JSON.stringify(fields), old.id);
            updated++;
          } else {
            contactId = old.id;
            unchanged++;
          }
          link.run(id, contactId);
        }
        const summary = { ...summarize(result, imp.rows.length), created, updated, unchanged, committedAt: new Date().toISOString() };
        db.prepare('UPDATE imports SET mapping=?, summary=? WHERE id=?').run(
          JSON.stringify({ ...mapping, defaultCountry: country }),
          JSON.stringify(summary),
          id,
        );
      })();
      return { importId: id, ...parseJson(db.prepare('SELECT summary FROM imports WHERE id=?').get(id).summary, {}) };
    },

    /** Rows that were skipped (invalid or duplicate) so the user can fix them and re-upload. */
    problemsCsv(id) {
      const imp = load(id);
      const saved = parseJson(imp.mapping, null);
      const country = (saved?.defaultCountry ?? settings.get().defaultCountry).toUpperCase();
      const mapping = saved ?? suggestMapping(imp.headers, imp.rows, country);
      if (!mapping.phone) throw badRequest('NO_MAPPING', 'Choose the phone column first');
      const { invalid, duplicates } = evaluate(imp, mapping, country);
      const rows = [
        ...invalid.map((r) => ({ row: r.row, name: r.name, phone: r.phone, problem: REASON_TEXT[r.reason] })),
        ...duplicates.map((r) => ({ row: r.row, name: r.name, phone: r.phone, problem: 'Duplicate of an earlier row in this file' })),
      ].sort((a, b) => a.row - b.row);
      return toCsv(rows, ['row', 'name', 'phone', 'problem']);
    },

    remove(id) {
      load(id);
      db.prepare('DELETE FROM imports WHERE id = ?').run(id);
    },

    shutdown: shutdownOcr,

    cleanup() {
      const days = settings.get().importRetentionDays;
      return db.prepare("DELETE FROM imports WHERE created_at < datetime('now', ?)").run(`-${days} days`).changes;
    },
  };
}
