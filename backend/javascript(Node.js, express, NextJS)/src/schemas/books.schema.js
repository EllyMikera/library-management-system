const Joi = require('joi');

const fields = {
  isbn: Joi.string().max(20),
  title: Joi.string().trim().max(255),
  description: Joi.string().allow(''),
  publisher: Joi.string().max(150),
  published_year: Joi.number().integer(),
  category_id: Joi.number().integer().allow(null),
  author_ids: Joi.array().items(Joi.number().integer()),
  total_copies: Joi.number().integer().min(1),
};

const bookInput = Joi.object({
  ...fields,
  title: fields.title.required(),
  total_copies: fields.total_copies.default(1),
});

const bookPatch = Joi.object({
  isbn: fields.isbn,
  title: fields.title,
  description: fields.description,
  publisher: fields.publisher,
  published_year: fields.published_year,
  category_id: fields.category_id,
  author_ids: fields.author_ids,
  total_copies: fields.total_copies,
}).min(1);

const listQuery = Joi.object({
  q: Joi.string(),
  category_id: Joi.number().integer(),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  sort: Joi.string(),
});

const bookIdParam = Joi.object({ bookId: Joi.number().integer().positive().required() });

module.exports = { bookInput, bookPatch, listQuery, bookIdParam };
