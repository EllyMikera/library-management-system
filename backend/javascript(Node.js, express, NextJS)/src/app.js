const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const environment = require('./config/environment');
const createCorsOptions = require('./config/cors');
const { hasRequiredDatabaseSchema } = require('./config/readiness');
const pool = require('./config/database');

const requestLoggerMiddleware = require('./middlewares/request-logger.middleware');
const errorMiddleware = require('./middlewares/error.middleware');
const notFoundMiddleware = require('./middlewares/not-found.middleware');

const aiRoutes = require('./routes/ai.routes');
const authRoutes = require('./routes/auth.routes');
const booksRoutes = require('./routes/books.routes');
const finesRoutes = require('./routes/fines.routes');
const integrationsRoutes = require('./routes/integrations.routes');
const loansRoutes = require('./routes/loans.routes');
const membersRoutes = require('./routes/members.routes');
const reservationsRoutes = require('./routes/reservations.routes');

const app = express();
const apiRouter = express.Router();

if (environment.trustedProxyIps?.length > 0) {
  app.set('trust proxy', environment.trustedProxyIps);
}

// Global middleware
app.use(requestLoggerMiddleware);
app.use(helmet());
app.use(cors(createCorsOptions(environment)));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Basic application health check
app.get('/health', (_request, response) => {
  response.status(200).json({
    success: true,
    message: 'Library API is running',
    data: {
      status: 'ok',
    },
  });
});

// Application and database readiness check
app.get('/health/ready', async (_request, response) => {
  try {
    const schemaAvailable = await hasRequiredDatabaseSchema(pool);
    if (!schemaAvailable) {
      return response.status(503).json({
        success: false,
        message: 'Library API is not ready',
        data: {
          application: 'ok',
          database: 'unavailable',
        },
      });
    }

    return response.status(200).json({
      success: true,
      message: 'Library API is ready',
      data: {
        application: 'ok',
        database: 'connected',
      },
    });
  } catch (_error) {
    return response.status(503).json({
      success: false,
      message: 'Library API is not ready',
      data: {
        application: 'ok',
        database: 'unavailable',
      },
    });
  }
});

apiRouter.use('/ai', aiRoutes);
apiRouter.use('/auth', authRoutes);
apiRouter.use('/books', booksRoutes);
apiRouter.use('/fines', finesRoutes);
apiRouter.use('/integrations', integrationsRoutes);
apiRouter.use('/loans', loansRoutes);
apiRouter.use('/members', membersRoutes);
apiRouter.use('/reservations', reservationsRoutes);

app.use('/v1', apiRouter);

// Error handling
app.use(notFoundMiddleware);
app.use(errorMiddleware);

module.exports = app;
