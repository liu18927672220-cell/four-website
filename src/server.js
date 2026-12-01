// Entry point: node src/server.js
import { loadConfig } from './config.js';
import { createApp } from './app.js';

const config = loadConfig();
const { app, close } = createApp(config);

const server = app.listen(config.port, config.host, () => {
  console.log(`Four website running on ${config.siteUrl} (port ${config.port}, ${config.nodeEnv})`);
  console.log(`Admin panel: ${config.siteUrl}${config.adminPath}`);
});

server.headersTimeout = 30_000;
server.requestTimeout = 60_000;
server.keepAliveTimeout = 10_000;

function shutdown(signal) {
  console.log(`${signal} received, shutting down…`);
  server.close(() => {
    close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
