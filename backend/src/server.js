const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3000;

// Rate limiting — максимум 20 запросов в минуту
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  skip: (req) => req.method === 'GET' && req.path.endsWith('/health'),
  message: { error: 'Слишком много запросов. Подождите минуту.' }
});

// Middleware
app.use(helmet());
app.use(cors({ origin: true })); // разрешаем все — Electron открывает через file://
app.use(morgan('dev'));
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ extended: true, limit: '100mb' }));
app.use('/api/', limiter);

// Health Check
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// API Routes
app.use('/api/transcribe', require('./routes/transcribe'));
app.use('/api/analyze', require('./routes/analyze'));
app.use('/api/diarize', require('./routes/diarize_setup'));
app.use('/api/agent', require('./routes/agent'));

// 404 Handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// Error Handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'Internal Server Error' });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`✓ Сервер запущен: http://localhost:${PORT}`);
  console.log('✓ ASR: выбранная модель GigaAM · диаризация: Community-1');
});

module.exports = app;
