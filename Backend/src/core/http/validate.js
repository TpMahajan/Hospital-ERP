import { z } from 'zod';
import { validationError } from '../errors/app-error.js';
import { zodDetails } from './error-handler.js';

/**
 * Validate request parts with zod. Parsed values are exposed on `req.valid` — Express 5 makes
 * `req.query` read-only, and handlers must only ever consume validated input.
 *
 *   router.post('/x', validate({ body: schema }), (req, res) => req.valid.body)
 */
export function validate({ body, query, params } = {}) {
  return (req, _res, next) => {
    const valid = {};
    const issues = [];
    const run = (name, schema, input) => {
      if (!schema) return;
      const result = schema.safeParse(input);
      if (result.success) valid[name] = result.data;
      else issues.push(...zodDetails(result.error).map((d) => ({ ...d, in: name })));
    };
    run('body', body, req.body ?? {});
    run('query', query, req.query);
    run('params', params, req.params);
    if (issues.length) return next(validationError(issues));
    req.valid = valid;
    next();
  };
}

export const objectId = () =>
  z.string().regex(/^[a-f\d]{24}$/i, 'Must be a 24-character hex ObjectId');

/**
 * List-query helper implementing the conventions in docs/API_CONVENTIONS.md:
 *   ?page=1&limit=25&sort=-createdAt,name&q=text&<filterField>=value
 * `sortable` and `filters` are allow-lists — unknown sort fields are rejected, never passed
 * through to Mongo.
 */
export function listQuery({
  sortable = [],
  defaultSort = '-createdAt',
  filters = {},
  maxLimit = 100,
} = {}) {
  const sortSchema = z
    .string()
    .default(defaultSort)
    .transform((value, ctx) => {
      const out = [];
      for (const part of value.split(',').filter(Boolean)) {
        const desc = part.startsWith('-');
        const field = desc ? part.slice(1) : part;
        if (!sortable.includes(field)) {
          ctx.addIssue({ code: 'custom', message: `Cannot sort by "${field}"` });
          return z.NEVER;
        }
        out.push([field, desc ? -1 : 1]);
      }
      return out;
    });

  return z.object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(maxLimit).default(25),
    sort: sortSchema,
    q: z.string().trim().min(1).max(100).optional(),
    ...filters,
  });
}

export function paginationMeta({ page, limit, total }) {
  return { pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}
