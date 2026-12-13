const crypto = require('crypto');

const ApiError = require('../utils/ApiError');
const environment = require('../config/environment');

// Shared logger. Source: src/config/logger.js. Task: shared infrastructure (group leader).
// ASSUMPTION: `module.exports = logger` with .warn(message) and .error(message) methods. Adjust if it exports something else.
const logger = require('../config/logger');

// This module's own data access. Source: src/repositories/integrations.repository.js. Task: B8 (this module).
const repository = require('../repositories/integrations.repository');

// The Fines module owns writes to the fines table, so payment settlement goes
// through its repository rather than updating the table from Integrations.
const finesRepository = require('../repositories/fines.repository');

const API_PREFIX = '/v1'; // The API base path is fixed by the task instructions (Section 1).
const STALE_PENDING_MINUTES = environment.mpesa.stalePendingMinutes;

// Authorization roles are student and staff only. Centralizing the check
// prevents the retired role names from creeping back into ownership rules.
function isStaff(user) {
  return Boolean(user) && user.role === 'staff';
}

// ASSUMPTION: B6's authenticate middleware sets req.user with the member id as `memberId` or `id`.
function userIdOf(user) {
  const id = user.memberId !== undefined ? user.memberId : user.id;
  return Number(id);
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), environment.httpTimeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch (parseError) {
      body = null;
    }
    return { status: response.status, ok: response.ok, body };
  } catch (err) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') {
      throw new ApiError(504, 'External provider timed out');
    }
    throw new ApiError(502, 'Unable to reach external provider');
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Student verification ---------- */

function maskName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  return [parts[0], ...parts.slice(1).map((part) => `${part[0].toUpperCase()}.`)].join(' ');
}

async function verifyStudentEnrollment(regNo) {
  const member = await repository.findMemberByRegNo(regNo);
  if (!member) throw new ApiError(404, `Student ${regNo} was not found`);

  const unpaidFines = await repository.countUnpaidFinesForMember(member.id);
  const enrolled = member.isActive;
  const hasHold = unpaidFines > 0;

  let ineligibilityReason = null;
  if (!enrolled) ineligibilityReason = 'Member account is not active';
  else if (hasHold) ineligibilityReason = 'Member has unpaid fines';

  return {
    reg_no: member.regNo,
    enrolled,
    full_name: maskName(member.fullName),
    member_type: member.memberType,
    enrollment_status: enrolled ? 'active' : 'inactive',
    is_eligible_to_borrow: enrolled && !hasHold,
    ineligibility_reason: ineligibilityReason
  };
}

/* ---------- ISBN lookup ---------- */

function isbn13CheckDigit(first12) {
  let total = 0;
  for (let i = 0; i < 12; i += 1) total += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (total % 10)) % 10;
}

function cleanIsbn(input) {
  return String(input || '').replace(/[-\s]/g, '').toUpperCase();
}

function normaliseIsbn(cleaned) {
  if (/^\d{9}[\dX]$/.test(cleaned)) {
    let sum = 0;
    for (let i = 0; i < 10; i += 1) {
      sum += (cleaned[i] === 'X' ? 10 : Number(cleaned[i])) * (10 - i);
    }
    if (sum % 11 !== 0) throw new ApiError(422, 'ISBN checksum is invalid');
    const first12 = `978${cleaned.slice(0, 9)}`;
    return `${first12}${isbn13CheckDigit(first12)}`;
  }
  if (/^\d{13}$/.test(cleaned)) {
    if (isbn13CheckDigit(cleaned.slice(0, 12)) !== Number(cleaned[12])) {
      throw new ApiError(422, 'ISBN checksum is invalid');
    }
    return cleaned;
  }
  throw new ApiError(400, 'ISBN must be a valid ISBN-10 or ISBN-13');
}

// The response extends the BookInput shape from the OpenAPI spec so B1 can use it to prefill a book.
async function localBookResponse(book) {
  const authors = await repository.findAuthorsByBookId(book.id);
  return {
    isbn: book.isbn,
    title: book.title,
    description: book.description,
    publisher: book.publisher,
    published_year: book.publishedYear,
    category_id: book.categoryId,
    author_ids: authors.map((author) => author.id),
    total_copies: book.totalCopies,
    author_names: authors.map((author) => author.name),
    page_count: null,
    cover_url: null,
    source_provider: 'LocalCatalogue',
    in_catalogue: true,
    book_id: book.id
  };
}

async function lookupBookByIsbn(isbnInput) {
  const cleaned = cleanIsbn(isbnInput);

  const localByInput = await repository.findBookByIsbn(cleaned);
  if (localByInput) return localBookResponse(localByInput);

  const isbn = normaliseIsbn(cleaned);
  if (isbn !== cleaned) {
    const localByNormalised = await repository.findBookByIsbn(isbn);
    if (localByNormalised) return localBookResponse(localByNormalised);
  }

  const key = `ISBN:${isbn}`;
  const response = await fetchJson(
    `https://openlibrary.org/api/books?bibkeys=${encodeURIComponent(key)}&format=json&jscmd=data`
  );
  if (!response.ok || !response.body) {
    throw new ApiError(502, 'ISBN provider returned an invalid response');
  }
  const record = response.body[key];
  if (!record) throw new ApiError(404, `No book found for ISBN ${isbn}`);

  const yearMatch = String(record.publish_date || '').match(/\d{4}/);
  const publisher = record.publishers && record.publishers[0] ? record.publishers[0].name : null;
  const authorNames = (record.authors || []).map((author) => author.name);
  const knownAuthors = await repository.findAuthorsByNames(authorNames);

  return {
    isbn,
    title: String(record.title || '').slice(0, 255),
    description: null,
    publisher: publisher ? publisher.slice(0, 150) : null,
    published_year: yearMatch ? Number(yearMatch[0]) : null,
    category_id: null,
    author_ids: knownAuthors.map((author) => author.id),
    total_copies: 1,
    author_names: authorNames,
    page_count: record.number_of_pages || null,
    cover_url: record.cover ? record.cover.large || record.cover.medium || null : null,
    source_provider: 'OpenLibrary',
    in_catalogue: false,
    book_id: null
  };
}

/* ---------- Daraja ---------- */

let tokenCache = { value: null, expiresAt: 0 };

function darajaTimestamp() {
  return new Date(Date.now() + 3 * 60 * 60 * 1000)
    .toISOString()
    .replace(/[-T:]/g, '')
    .slice(0, 14);
}

function darajaPassword(timestamp) {
  return Buffer.from(
    `${environment.mpesa.shortcode}${environment.mpesa.passkey}${timestamp}`
  ).toString('base64');
}

function buildCallbackUrl() {
  const base = String(environment.publicBaseUrl || '').replace(/\/+$/, '');
  const token = environment.mpesa.callbackToken;
  if (!/^https:\/\//i.test(base) || !token) {
    throw new ApiError(500, 'PUBLIC_BASE_URL (https) and MPESA_CALLBACK_TOKEN must be configured');
  }
  return `${base}${API_PREFIX}/integrations/payments/mpesa/callback/${encodeURIComponent(token)}`;
}

async function getDarajaToken() {
  if (tokenCache.value && Date.now() < tokenCache.expiresAt) return tokenCache.value;

  const credentials = Buffer.from(
    `${environment.mpesa.consumerKey}:${environment.mpesa.consumerSecret}`
  ).toString('base64');
  const response = await fetchJson(
    `${environment.mpesa.baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${credentials}` } }
  );
  if (!response.ok || !response.body || !response.body.access_token) {
    throw new ApiError(502, 'Could not authenticate with Daraja');
  }
  const lifetimeMs = (Number(response.body.expires_in) || 3599) * 1000;
  tokenCache = { value: response.body.access_token, expiresAt: Date.now() + lifetimeMs - 60000 };
  return tokenCache.value;
}

async function darajaStkPush({ phone, amount, fineId, callbackUrl }) {
  const token = await getDarajaToken();
  const timestamp = darajaTimestamp();
  const response = await fetchJson(`${environment.mpesa.baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: environment.mpesa.shortcode,
      Password: darajaPassword(timestamp),
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: amount,
      PartyA: phone,
      PartyB: environment.mpesa.shortcode,
      PhoneNumber: phone,
      CallBackURL: callbackUrl,
      AccountReference: `FINE-${fineId}`.slice(0, 12),
      TransactionDesc: 'Library fine'
    })
  });

  if (!response.ok || !response.body || String(response.body.ResponseCode) !== '0') {
    const reason = response.body && (response.body.errorMessage || response.body.ResponseDescription);
    throw new ApiError(502, reason || 'Daraja rejected the payment request');
  }
  return response.body;
}

async function darajaStkQuery(checkoutRequestId) {
  const token = await getDarajaToken();
  const timestamp = darajaTimestamp();
  const response = await fetchJson(`${environment.mpesa.baseUrl}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: environment.mpesa.shortcode,
      Password: darajaPassword(timestamp),
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId
    })
  });

  if (response.body && response.body.errorCode === '500.001.1001') return { pending: true };
  if (!response.ok || !response.body || response.body.ResultCode === undefined) {
    throw new ApiError(502, 'Could not query payment status from Daraja');
  }
  return {
    pending: false,
    resultCode: Number(response.body.ResultCode),
    resultDesc: response.body.ResultDesc
  };
}

/* ---------- Payments ---------- */

function normalisePhone(input) {
  const digits = String(input || '').replace(/\D/g, '');
  if (/^254[71]\d{8}$/.test(digits)) return digits;
  if (/^0[71]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^[71]\d{8}$/.test(digits)) return `254${digits}`;
  return null;
}

function statusFromResultCode(resultCode) {
  const code = Number(resultCode);
  if (code === 0) return 'paid';
  if (code === 1032) return 'cancelled';
  if (code === 1037) return 'timeout';
  return 'failed';
}

function scopeIdempotencyKey(key, user) {
  if (!key) return null;
  return crypto.createHash('sha256').update(`${userIdOf(user)}:${key}`).digest('hex');
}

function toInitiateResponse(payment) {
  return {
    checkout_request_id: payment.checkoutRequestId,
    merchant_request_id: payment.merchantRequestId,
    fine_id: payment.fineId,
    amount: payment.amount,
    status: payment.status,
    customer_message: 'Success. Request accepted for processing'
  };
}

async function replayExisting(storedKey, fineId) {
  const existing = await repository.findPaymentByIdempotencyKey(storedKey);
  if (!existing) return null;
  if (existing.fineId !== fineId) {
    throw new ApiError(409, 'This Idempotency-Key was already used for a different fine');
  }
  if (!existing.checkoutRequestId) {
    if (existing.status === 'pending') {
      throw new ApiError(409, 'A request with this Idempotency-Key is still being processed');
    }
    throw new ApiError(409, 'The earlier attempt with this key did not complete; retry with a new Idempotency-Key');
  }
  return toInitiateResponse(existing);
}

async function applyPaymentResult(checkoutRequestId, { merchantRequestId, resultCode, resultDesc, receipt, amount }) {
  await repository.withTransaction(async (connection) => {
    const payment = await repository.findPaymentByCheckoutRequestId(checkoutRequestId, connection, true);
    if (!payment) {
      logger.warn(`M-Pesa result for unknown CheckoutRequestID ${checkoutRequestId}`);
      return;
    }

    if (merchantRequestId && payment.merchantRequestId && payment.merchantRequestId !== merchantRequestId) {
      throw new ApiError(400, 'MerchantRequestID does not match the payment');
    }

    if (payment.status !== 'pending') {
      if (payment.status === 'paid' && !payment.mpesaReceipt && receipt) {
        await repository.setPaymentReceipt(payment.id, receipt, connection);
        await finesRepository.setReceipt(connection, payment.fineId, receipt);
      } else if (payment.status !== 'paid' && Number(resultCode) === 0) {
        logger.warn(`Late successful M-Pesa result for ${payment.status} payment ${payment.id}; reconcile manually`);
      }
      return;
    }

    const finalReceipt = receipt || payment.mpesaReceipt;
    let status = statusFromResultCode(resultCode);
    let description = resultDesc;
    if (status === 'paid' && amount !== null && amount < Math.ceil(payment.amount)) {
      status = 'failed';
      description = 'Amount paid is less than the fine amount';
    }

    await repository.updatePaymentResult(
      payment.id,
      { status, resultCode: Number(resultCode), resultDesc: description, receipt: finalReceipt },
      connection
    );
    if (status === 'paid') {
      await finesRepository.markPaid(connection, payment.fineId, finalReceipt);
    }
  });
}

async function initiateMpesaPayment({ fine_id: fineId, phone }, user, idempotencyKey) {
  if (!user) throw new ApiError(401, 'Authentication required');

  const callbackUrl = buildCallbackUrl();
  const storedKey = scopeIdempotencyKey(idempotencyKey, user);

  if (storedKey) {
    const replay = await replayExisting(storedKey, fineId);
    if (replay) return replay;
  }

  let created;
  try {
    created = await repository.withTransaction(async (connection) => {
      const found = await repository.findFineById(fineId, connection, true);
      if (!found) throw new ApiError(404, `Fine ${fineId} was not found`);
      if (!isStaff(user) && found.memberId !== userIdOf(user)) {
        throw new ApiError(403, 'You can only pay your own fines');
      }
      if (found.status === 'paid') {
        throw new ApiError(409, 'This fine has already been paid');
      }
      await repository.expireStalePendingPayments(fineId, STALE_PENDING_MINUTES, connection);
      const pending = await repository.findPendingPaymentForFine(fineId, connection);
      if (pending) {
        throw new ApiError(409, 'A payment for this fine is already pending; check its status with refresh=true');
      }

      let resolvedPhone = phone ? normalisePhone(phone) : null;
      if (!resolvedPhone) {
        const member = await repository.findMemberById(found.memberId);
        resolvedPhone = member ? normalisePhone(member.phone) : null;
      }
      if (!resolvedPhone) {
        throw new ApiError(422, 'A valid Safaricom phone number is required');
      }

      const paymentId = await repository.createPayment(
        { fineId, memberId: found.memberId, phone: resolvedPhone, amount: found.amount, storedKey },
        connection
      );
      return { paymentId, fine: found, payerPhone: resolvedPhone };
    });
  } catch (err) {
    if (storedKey && err.code === 'ER_DUP_ENTRY') {
      const replay = await replayExisting(storedKey, fineId);
      if (replay) return replay;
    }
    throw err;
  }

  const { paymentId, fine, payerPhone } = created;

  let daraja;
  try {
    daraja = await darajaStkPush({ phone: payerPhone, amount: Math.ceil(fine.amount), fineId, callbackUrl });
  } catch (err) {
    if (err.statusCode === 504) {
      // The prompt may still reach the phone, so the payment stays pending instead of failed.
      throw new ApiError(504, 'Daraja did not respond in time. The prompt may still reach the phone, so wait a few minutes before retrying');
    }
    await repository.markPaymentFailed(paymentId, err.message);
    throw err;
  }

  await repository.attachCheckoutIds(paymentId, daraja.CheckoutRequestID, daraja.MerchantRequestID);

  return {
    checkout_request_id: daraja.CheckoutRequestID,
    merchant_request_id: daraja.MerchantRequestID,
    fine_id: fineId,
    amount: fine.amount,
    status: 'pending',
    customer_message: daraja.CustomerMessage
  };
}

function tokensMatch(received, expected) {
  const receivedBuffer = Buffer.from(String(received));
  const expectedBuffer = Buffer.from(String(expected));
  return (
    receivedBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(receivedBuffer, expectedBuffer)
  );
}

// Task rule: verify the provider's confirmation before marking a fine paid.
// A callback claiming success is checked against Daraja's STK Push Query first.
async function confirmWithDaraja(checkoutRequestId) {
  try {
    const result = await darajaStkQuery(checkoutRequestId);
    if (result.pending) return { state: 'unconfirmed' };
    return { state: result.resultCode === 0 ? 'confirmed' : 'rejected', result };
  } catch (err) {
    logger.warn(`Could not confirm M-Pesa callback ${checkoutRequestId} with Daraja: ${err.message}`);
    return { state: 'unconfirmed' };
  }
}

async function handleMpesaCallback(callbackToken, payload) {
  if (!environment.mpesa.callbackToken || !tokensMatch(callbackToken, environment.mpesa.callbackToken)) {
    throw new ApiError(403, 'Invalid callback token');
  }

  const callback = payload.Body.stkCallback;
  const items = (callback.CallbackMetadata && callback.CallbackMetadata.Item) || [];
  const receiptItem = items.find((item) => item.Name === 'MpesaReceiptNumber');
  const amountItem = items.find((item) => item.Name === 'Amount');
  const checkoutRequestId = callback.CheckoutRequestID;

  if (Number(callback.ResultCode) !== 0) {
    await applyPaymentResult(checkoutRequestId, {
      merchantRequestId: callback.MerchantRequestID,
      resultCode: callback.ResultCode,
      resultDesc: callback.ResultDesc,
      receipt: null,
      amount: null
    });
    return;
  }

  if (!receiptItem || !amountItem || !Number.isFinite(Number(amountItem.Value))) {
    throw new ApiError(400, 'Successful callback is missing Amount or MpesaReceiptNumber');
  }
  const receipt = String(receiptItem.Value);

  const confirmation = await confirmWithDaraja(checkoutRequestId);

  if (confirmation.state === 'unconfirmed') {
    // Not marked paid yet. The receipt is kept so GET /payments/mpesa/status/...?refresh=true can settle it later.
    await repository.savePendingReceipt(checkoutRequestId, receipt);
    return;
  }

  if (confirmation.state === 'rejected') {
    logger.warn(`Callback for ${checkoutRequestId} claimed success but Daraja reports ${confirmation.result.resultCode}`);
    await applyPaymentResult(checkoutRequestId, {
      merchantRequestId: callback.MerchantRequestID,
      resultCode: confirmation.result.resultCode,
      resultDesc: confirmation.result.resultDesc,
      receipt: null,
      amount: null
    });
    return;
  }

  await applyPaymentResult(checkoutRequestId, {
    merchantRequestId: callback.MerchantRequestID,
    resultCode: callback.ResultCode,
    resultDesc: callback.ResultDesc,
    receipt,
    amount: Number(amountItem.Value)
  });
}

async function getMpesaPaymentStatus(checkoutRequestId, refresh, user) {
  if (!user) throw new ApiError(401, 'Authentication required');

  let payment = await repository.findPaymentByCheckoutRequestId(checkoutRequestId);
  if (!payment) throw new ApiError(404, `Payment ${checkoutRequestId} was not found`);

  if (!isStaff(user) && payment.memberId !== userIdOf(user)) {
    throw new ApiError(403, 'You can only view your own payments');
  }

  if (refresh && payment.status === 'pending') {
    const result = await darajaStkQuery(checkoutRequestId);
    if (!result.pending) {
      await applyPaymentResult(checkoutRequestId, {
        merchantRequestId: null,
        resultCode: result.resultCode,
        resultDesc: result.resultDesc,
        receipt: null,
        amount: null
      });
      payment = await repository.findPaymentByCheckoutRequestId(checkoutRequestId);
    }
  }

  return {
    checkout_request_id: payment.checkoutRequestId,
    fine_id: payment.fineId,
    amount: payment.amount,
    status: payment.status,
    mpesa_receipt: payment.mpesaReceipt,
    result_code: payment.resultCode,
    result_desc: payment.resultDesc,
    initiated_at: payment.initiatedAt,
    completed_at: payment.completedAt
  };
}

module.exports = {
  verifyStudentEnrollment,
  lookupBookByIsbn,
  initiateMpesaPayment,
  handleMpesaCallback,
  getMpesaPaymentStatus,
  buildCallbackUrl,
};
