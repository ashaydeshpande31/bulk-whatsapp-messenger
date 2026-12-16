import { z } from 'zod';

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code, message, details) => new HttpError(400, code, message, details);
export const notFound = (what = 'Resource') => new HttpError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (code, message, details) => new HttpError(409, code, message, details);

/** Parse with zod and throw a readable 400 on failure. */
export function parse(schema, data) {
  const res = schema.safeParse(data ?? {});
  if (!res.success) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Some fields are invalid',
      res.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    );
  }
  return res.data;
}

export const idParam = (value, what = 'id') => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw badRequest('INVALID_ID', `Invalid ${what}`);
  return n;
};

export const pageParams = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export function paginated(items, total, { page, pageSize }) {
  return { items, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export function errorMiddleware(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'The uploaded file is too large' } });
    }
    if (err?.name === 'MulterError') {
      return res.status(400).json({ error: { code: 'UPLOAD_ERROR', message: err.message } });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'BODY_TOO_LARGE', message: 'Request body is too large' } });
    }
    logger.error({ err, path: req.path, method: req.method }, 'Unhandled error');
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on the server' } });
  };
}
