import pino from 'pino';

const isDev = process.env.NODE_ENV !== 'production';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  transport: isDev
    ? {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'HH:MM:ss.l',
          ignore: 'pid,hostname',
        },
      }
    : undefined,
  // Scrub query strings that might contain tokens
  formatters: {
    log(obj) {
      if (typeof obj.url === 'string') {
        obj.url = obj.url.replace(/([?&])token=[^&]+/g, '$1token=<scrubbed>');
      }
      return obj;
    },
  },
});
