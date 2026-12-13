const { badRequest } = require('../errors');

const isInt = Number.isInteger;
const rules = {
  isbn: (v) => typeof v === 'string' && v.length <= 20,
  title: (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 255,
  description: (v) => typeof v === 'string',
  publisher: (v) => typeof v === 'string' && v.length <= 150,
  publishedYear: (v) => isInt(v),
  categoryId: (v) => v === null || isInt(v),
  authorIds: (v) => Array.isArray(v) && v.every(isInt),
  totalCopies: (v) => isInt(v) && v >= 0,
};

function pick(body, allowed, required = []) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('Request body must be a JSON object');
  }
  const out = {};
  for (const field of required) {
    if (body[field] === undefined) throw badRequest(`${field} is required`);
  }
  for (const field of allowed) {
    if (body[field] === undefined) continue;
    if (!rules[field](body[field])) throw badRequest(`${field} is invalid`);
    out[field] = body[field];
  }
  return out;
}

const INPUT = ['isbn', 'title', 'description', 'publisher', 'publishedYear', 'categoryId', 'authorIds', 'totalCopies'];
const PATCH = ['title', 'description', 'publisher', 'publishedYear', 'categoryId', 'totalCopies'];

exports.validateInput = (body) => pick(body, INPUT, ['title']);
exports.validatePatch = (body) => {
  const out = pick(body, PATCH);
  if (Object.keys(out).length === 0) throw badRequest('Provide at least one field to update');
  return out;
};