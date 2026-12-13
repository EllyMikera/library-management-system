module.exports = (err, req, res, next) => {
  if (err.status && err.code) {
    return res.status(err.status).json({ code: err.code, message: err.message });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ code: 'BAD_REQUEST', message: 'Invalid JSON body' });
  }
  console.error(err); // log server-side only, never expose details
  res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Unexpected server error' });
};