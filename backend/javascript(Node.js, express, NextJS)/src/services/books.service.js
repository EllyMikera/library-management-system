const ApiError = require('../utils/ApiError');
const repo = require('../repositories/books.repository');

async function list(query) {
  const page = Number(query.page) || 1;
  const limit = Number(query.limit) || 20;
  const category_id = query.category_id !== undefined ? Number(query.category_id) : undefined;
  const { rows, total } = await repo.list({ ...query, page, limit, category_id });
  return { rows, meta: { page, limit, total, total_pages: Math.ceil(total / limit) } };
}

async function get(id) {
  const book = await repo.findById(id);
  if (!book) throw new ApiError(404, `Book ${id} was not found`);
  return book;
}

async function assertIsbnFree(isbn, exceptId) {
  if (!isbn) return;
  const existing = await repo.findByIsbn(isbn);
  if (existing && existing.id !== exceptId) {
    throw new ApiError(409, `A book with ISBN ${isbn} already exists`);
  }
}

async function assertReferences({ category_id, author_ids }) {
  if (category_id != null && !(await repo.categoryExists(category_id))) {
    throw new ApiError(422, `Category ${category_id} does not exist`);
  }
  if (author_ids && (await repo.countMissingAuthors(author_ids)) > 0) {
    throw new ApiError(422, 'One or more author_ids do not exist');
  }
}

async function assertTotalFitsLoans(id, newTotal) {
  const onLoan = await repo.countActiveLoans(id);
  if (newTotal < onLoan) {
    throw new ApiError(422, `total_copies cannot be below the ${onLoan} copies currently on loan`);
  }
}

function translateDuplicateIsbn(error) {
  const message = `${error?.message || ''} ${error?.sqlMessage || ''}`;
  if (error?.code === 'ER_DUP_ENTRY' && message.includes('uq_books_isbn')) {
    return new ApiError(409, 'A book with this ISBN already exists');
  }
  return error;
}

async function create(input) {
  await assertIsbnFree(input.isbn);
  await assertReferences(input);
  try {
    return await repo.create({ ...input, total_copies: input.total_copies ?? 1 });
  } catch (error) {
    throw translateDuplicateIsbn(error);
  }
}

async function replace(id, input) {
  await get(id);
  await assertIsbnFree(input.isbn, id);
  await assertReferences(input);
  const total = input.total_copies ?? 1;
  await assertTotalFitsLoans(id, total);
  try {
    return await repo.replace(id, { ...input, total_copies: total });
  } catch (error) {
    throw translateDuplicateIsbn(error);
  }
}

async function update(id, patch) {
  await get(id);
  if (patch.isbn) await assertIsbnFree(patch.isbn, id);
  await assertReferences(patch);
  if (patch.total_copies !== undefined) await assertTotalFitsLoans(id, patch.total_copies);
  try {
    return await repo.update(id, patch);
  } catch (error) {
    throw translateDuplicateIsbn(error);
  }
}

async function remove(id) {
  await get(id);
  if ((await repo.countAllLoans(id)) > 0) {
    throw new ApiError(409, 'Book has loan records and cannot be removed');
  }
  if ((await repo.countReservations(id)) > 0) {
    throw new ApiError(409, 'Book has reservation records and cannot be removed');
  }
  await repo.remove(id);
}

module.exports = { list, get, create, replace, update, remove };
