const express = require('express');
const booksRoutes = require('./routes/books.routes');
const errorHandler = require('./middleware/errorHandler');

const app = express();
app.use(express.json());
app.use('/v1/books', booksRoutes);
app.use(errorHandler);

module.exports = app;