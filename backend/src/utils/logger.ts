import winston from 'winston';
import path from 'path';

const logDir = 'logs';

const logLevels = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
  trace: 4
};

const logColors = {
  error: 'red',
  warn: 'yellow',
  info: 'green',
  debug: 'blue',
  trace: 'gray'
};

winston.addColors(logColors);

const logger = winston.createLogger({
  levels: logLevels,
  defaultMeta: { service: 'veterinary-consultation-api' },
  transports: [
    new winston.transports.File({
      filename: path.join(logDir, 'error.log'),
      level: 'error',
      format: winston.format.combine(
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        winston.format.errors({ stack: true }),
        winston.format.json()
      ),
      maxsize: 5242880, // 5MB
      maxFiles: 5
    }),
    new winston.transports.File({
      filename: path.join(logDir, 'combined.log'),
      format: winston.format.combine(
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        winston.format.json()
      ),
      maxsize: 5242880,
      maxFiles: 5
    })
  ]
});

// Always log to the console: Render (and any host) shows only what the process prints, so without this a live site
// (NODE_ENV=production) would show no application log at all. The files above are kept for local runs.
// The timestamp is added here too - without it every line began with "undefined".
if (process.env.NODE_ENV !== 'production') {
  logger.add(new winston.transports.Console({
    format: winston.format.combine(
      winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
      winston.format.colorize(),
      winston.format.printf(({ level, message, timestamp, ...metadata }) => {
        let meta = '';
        if (Object.keys(metadata).length > 0) {
          meta = JSON.stringify(metadata);
        }
        return `${timestamp} [${level}]: ${message} ${meta}`;
      })
    )
  }));
} else {
  // Production: one JSON object per line, no colour codes, so the host's log search can read it.
  logger.add(new winston.transports.Console({
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.errors({ stack: true }),
      winston.format.json()
    )
  }));
}

export default logger;
