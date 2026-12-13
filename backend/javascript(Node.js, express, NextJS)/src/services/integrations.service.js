// Contains integration workflows and coordinates repositories and external services.
const crypto = require('crypto');
const repository = require('./integrations.repository');

class AppError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Number(process.env.HTTP_TIMEOUT_MS) || 10000);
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
    if (err.name === 'AbortError') {
      throw new AppError(504, 'PROVIDER_TIMEOUT', 'External provider timed out');
    }
    throw new AppError(502, 'PROVIDER_UNAVAILABLE', 'Unable to reach external provider');
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Student verification (members table is the registry) ---------- */

async function verifyStudentEnrollment(regNo) {
  const member = await repository.findMemberByRegNo(regNo);
  if (!member) throw new AppError(404, 'NOT_FOUND', `Student ${regNo} was not found`);

  const unpaidFines = await repository.countUnpaidFinesForMember(member.id);
  const enrolled = member.isActive;
  const hasHold = unpaidFines > 0;

  let ineligibilityReason = null;
  if (!enrolled) ineligibilityReason = 'Member account is not active';
  else if (hasHold) ineligibilityReason = 'Member has unpaid fines';

  return {
    regNo: member.regNo,
    enrolled,
    fullName: member.fullName,
    memberType: member.memberType,
    enrollmentStatus: enrolled ? 'active' : 'inactive',
    isEligibleToBorrow: enrolled && !hasHold,
    ineligibilityReason
  };
}

/* ---------- ISBN lookup ---------- */

function isbn13CheckDigit(first12) {
  let total = 0;
  for (let i = 0; i < 12; i += 1) total += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (total % 10)) % 10;
}

function cleanIsbn(input) {
  return String(input).replace(/[-\s]/g, '').toUpperCase();
}

function normaliseIsbn(cleaned) {
  if (/^\d{9}[\dX]$/.test(cleaned)) {
    let sum = 0;
    for (let i = 0; i < 10; i += 1) {
      sum += (cleaned[i] === 'X' ? 10 : Number(cleaned[i])) * (10 - i);
    }
    if (sum % 11 !== 0) throw new AppError(400, 'INVALID_ISBN', 'ISBN checksum is invalid');
    const first12 = `978${cleaned.slice(0, 9)}`;
    return `${first12}${isbn13CheckDigit(first12)}`;
  }
  if (/^\d{13}$/.test(cleaned)) {
    if (isbn13CheckDigit(cleaned.slice(0, 12)) !== Number(cleaned[12])) {
      throw new AppError(400, 'INVALID_ISBN', 'ISBN checksum is invalid');
    }
    return cleaned;
  }
  throw new AppError(400, 'INVALID_ISBN', 'ISBN must be a valid ISBN-10 or ISBN-13');
}

async function localBookResponse(book) {
  const authorNames = await repository.findAuthorNamesByBookId(book.id);
  return {
    isbn: book.isbn,
    title: book.title,
    description: book.description,
    publisher: book.publisher,
    publishedYear: book.publishedYear,
    pageCount: null,
    authorNames,
    coverUrl: null,
    sourceProvider: 'LocalCatalogue',
    inCatalogue: true,
    bookId: book.id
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
    `https://openlibrary.org/api/books?bibkeys=${key}&format=json&jscmd=data`
  );
  if (!response.ok || !response.body) {
    throw new AppError(502, 'ISBN_PROVIDER_ERROR', 'ISBN provider returned an invalid response');
  }
  const record = response.body[key];
  if (!record) throw new AppError(404, 'NOT_FOUND', `No book found for ISBN ${isbn}`);

  const yearMatch = String(record.publish_date || '').match(/\d{4}/);
  const publisher = record.publishers && record.publishers[0] ? record.publishers[0].name : null;
  return {
    isbn,
    title: String(record.title || '').slice(0, 255),
    description: null,
    publisher: publisher ? publisher.slice(0, 150) : null,
    publishedYear: yearMatch ? Number(yearMatch[0]) : null,
    pageCount: record.number_of_pages || null,
    authorNames: (record.authors || []).map((author) => author.name),
    coverUrl: record.cover ? record.cover.large || record.cover.medium || null : null,
    sourceProvider: 'OpenLibrary',
    inCatalogue: false,
    bookId: null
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
    `${process.env.MPESA_SHORTCODE}${process.env.MPESA_PASSKEY}${timestamp}`
  ).toString('base64');
}

async function getDarajaToken() {
  if (tokenCache.value && Date.now() < tokenCache.expiresAt) return tokenCache.value;

  const credentials = Buffer.from(
    `${process.env.MPESA_CONSUMER_KEY}:${process.env.MPESA_CONSUMER_SECRET}`
  ).toString('base64');
  const response = await fetchJson(
    `${process.env.MPESA_BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${credentials}` } }
  );
  if (!response.ok || !response.body || !response.body.access_token) {
    throw new AppError(502, 'DARAJA_AUTH_FAILED', 'Could not authenticate with Daraja');
  }
  const lifetimeMs = (Number(response.body.expires_in) || 3599) * 1000;
  tokenCache = { value: response.body.access_token, expiresAt: Date.now() + lifetimeMs - 60000 };
  return tokenCache.value;
}

async function darajaStkPush({ phone, amount, fineId }) {
  const token = await getDarajaToken();
  const timestamp = darajaTimestamp();
  const response = await fetchJson(`${process.env.MPESA_BASE_URL}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: process.env.MPESA_SHORTCODE,
      Password: darajaPassword(timestamp),
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: amount,
      PartyA: phone,
      PartyB: process.env.MPESA_SHORTCODE,
      PhoneNumber: phone,
      CallBackURL: `${process.env.PUBLIC_BASE_URL}/v1/payments/mpesa/callback/${process.env.MPESA_CALLBACK_TOKEN}`,
      AccountReference: `FINE-${fineId}`.slice(0, 12),
      TransactionDesc: 'Library fine'
    })
  });

  if (!response.ok || !response.body || String(response.body.ResponseCode) !== '0') {
    const reason = response.body && (response.body.errorMessage || response.body.ResponseDescription);
    throw new AppError(502, 'DARAJA_REJECTED', reason || 'Daraja rejected the payment request');
  }
  return response.body;
}

async function darajaStkQuery(checkoutRequestId) {
  const token = await getDarajaToken();
  const timestamp = darajaTimestamp();
  const response = await fetchJson(`${process.env.MPESA_BASE_URL}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: process.env.MPESA_SHORTCODE,
      Password: darajaPassword(timestamp),
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId
    })
  });

  if (response.body && response.body.errorCode === '500.001.1001') return { pending: true };
  if (!response.ok || !response.body || response.body.ResultCode === undefined) {
    throw new AppError(502, 'DARAJA_QUERY_FAILED', 'Could not query payment status from Daraja');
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
  let phone = null;
  if (/^254[71]\d{8}$/.test(digits)) phone = digits;
  else if (/^0[71]\d{8}$/.test(digits)) phone = `254${digits.slice(1)}`;
  else if (/^[71]\d{8}$/.test(digits)) phone = `254${digits}`;
  return phone;
}

function statusFromResultCode(resultCode) {
  const code = Number(resultCode);
  if (code === 0) return 'paid';
  if (code === 1032) return 'cancelled';
  if (code === 1037) return 'timeout';
  return 'failed';
}

async function applyPaymentResult(checkoutRequestId, { resultCode, resultDesc, receipt, amount }) {
  await repository.withTransaction(async (connection) => {
    const payment = await repository.findPaymentByCheckoutRequestId(checkoutRequestId, connection, true);
    if (!payment) return;

    if (payment.status !== 'pending') {
      if (payment.status === 'paid' && !payment.mpesaReceipt && receipt) {
        await repository.setPaymentReceipt(payment.id, payment.fineId, receipt, connection);
      }
      return;
    }

    let status = statusFromResultCode(resultCode);
    let description = resultDesc;
    if (status === 'paid' && amount !== null && amount < Math.ceil(payment.amount)) {
      status = 'failed';
      description = 'Amount paid is less than the fine amount';
    }

    await repository.updatePaymentResult(
      payment.id,
      { status, resultCode: Number(resultCode), resultDesc: description, receipt },
      connection
    );
    if (status === 'paid') {
      await repository.markFinePaid(payment.fineId, receipt, connection);
    }
  });
}

function toInitiateResponse(payment) {
  return {
    checkoutRequestId: payment.checkoutRequestId,
    merchantRequestId: payment.merchantRequestId,
    fineId: payment.fineId,
    amount: payment.amount,
    status: payment.status,
    customerMessage: 'Success. Request accepted for processing'
  };
}

async function initiateMpesaPayment({ fineId, phone }, user, idempotencyKey) {
  if (idempotencyKey) {
    const existing = await repository.findPaymentByIdempotencyKey(idempotencyKey);
    if (existing) return toInitiateResponse(existing);
  }

  const { paymentId, fine, payerPhone } = await repository.withTransaction(async (connection) => {
    const found = await repository.findFineById(fineId, connection, true);
    if (!found) throw new AppError(404, 'NOT_FOUND', `Fine ${fineId} was not found`);
    if (user && user.role === 'student' && found.memberId !== user.memberId) {
      throw new AppError(403, 'FORBIDDEN', 'You can only pay your own fines');
    }
    if (found.status === 'paid') {
      throw new AppError(409, 'FINE_ALREADY_PAID', 'This fine has already been paid');
    }
    const pending = await repository.findPendingPaymentForFine(fineId, connection);
    if (pending) {
      throw new AppError(409, 'PAYMENT_PENDING', 'A payment for this fine is already pending');
    }

    let resolvedPhone = phone ? normalisePhone(phone) : null;
    if (!resolvedPhone) {
      const member = await repository.findMemberById(found.memberId);
      resolvedPhone = member ? normalisePhone(member.phone) : null;
    }
    if (!resolvedPhone) {
      throw new AppError(400, 'BAD_REQUEST', 'A valid Safaricom phone number is required');
    }

    const id = await repository.createPayment(
      { fineId, memberId: found.memberId, phone: resolvedPhone, amount: found.amount, idempotencyKey },
      connection
    );
    return { paymentId: id, fine: found, payerPhone: resolvedPhone };
  });

  let daraja;
  try {
    daraja = await darajaStkPush({ phone: payerPhone, amount: Math.ceil(fine.amount), fineId });
  } catch (err) {
    await repository.markPaymentFailed(paymentId, err.message);
    throw err;
  }

  await repository.attachCheckoutIds(paymentId, daraja.CheckoutRequestID, daraja.MerchantRequestID);

  return {
    checkoutRequestId: daraja.CheckoutRequestID,
    merchantRequestId: daraja.MerchantRequestID,
    fineId,
    amount: fine.amount,
    status: 'pending',
    customerMessage: daraja.CustomerMessage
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

async function handleMpesaCallback(callbackToken, payload) {
  if (!process.env.MPESA_CALLBACK_TOKEN || !tokensMatch(callbackToken, process.env.MPESA_CALLBACK_TOKEN)) {
    throw new AppError(403, 'FORBIDDEN', 'Invalid callback token');
  }

  const callback = payload.Body.stkCallback;
  const items = (callback.CallbackMetadata && callback.CallbackMetadata.Item) || [];
  const receiptItem = items.find((item) => item.Name === 'MpesaReceiptNumber');
  const amountItem = items.find((item) => item.Name === 'Amount');

  await applyPaymentResult(callback.CheckoutRequestID, {
    resultCode: callback.ResultCode,
    resultDesc: callback.ResultDesc,
    receipt: receiptItem ? String(receiptItem.Value) : null,
    amount: amountItem ? Number(amountItem.Value) : null
  });
}

async function getMpesaPaymentStatus(checkoutRequestId, refresh, user) {
  let payment = await repository.findPaymentByCheckoutRequestId(checkoutRequestId);
  if (!payment) throw new AppError(404, 'NOT_FOUND', `Payment ${checkoutRequestId} was not found`);

  if (user && user.role === 'student' && payment.memberId !== user.memberId) {
    throw new AppError(403, 'FORBIDDEN', 'You can only view your own payments');
  }

  if (refresh && payment.status === 'pending') {
    const result = await darajaStkQuery(checkoutRequestId);
    if (!result.pending) {
      await applyPaymentResult(checkoutRequestId, {
        resultCode: result.resultCode,
        resultDesc: result.resultDesc,
        receipt: null,
        amount: null
      });
      payment = await repository.findPaymentByCheckoutRequestId(checkoutRequestId);
    }
  }

  return {
    checkoutRequestId: payment.checkoutRequestId,
    fineId: payment.fineId,
    amount: payment.amount,
    status: payment.status,
    mpesaReceipt: payment.mpesaReceipt,
    resultCode: payment.resultCode,
    resultDesc: payment.resultDesc,
    initiatedAt: payment.initiatedAt,
    completedAt: payment.completedAt
  };
}

module.exports = {
  AppError,
  verifyStudentEnrollment,
  lookupBookByIsbn,
  initiateMpesaPayment,
  handleMpesaCallback,
  getMpesaPaymentStatus
};