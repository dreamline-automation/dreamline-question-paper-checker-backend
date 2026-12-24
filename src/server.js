import mongoose from 'mongoose';
import { createApp } from './app.js';
import { connectDb } from './config/db.js';
import { loadEnv } from './config/env.js';
import { startJobs } from './jobs/runner.js';

try {
  const env = loadEnv();
  const app = createApp(env);
  await connectDb(env.MONGODB_URI).catch((err) => {
    throw new Error(
      `Could not connect to the database (${err.name}).\n` +
        'Check MONGODB_URI in .env, and check that MongoDB Atlas > Network Access allows your internet address.',
    );
  });
  const stopJobs = startJobs(env);
  // On your own computer, other people on the same Wi-Fi cannot open the backend.
  const host = env.HOST ?? (env.NODE_ENV === 'production' ? undefined : '127.0.0.1');
  const server = app.listen(env.PORT, host, (err) => {
    if (err) {
      console.error(err.code === 'EADDRINUSE' ? `Port ${env.PORT} is already in use. Close the other window first.` : err);
      process.exit(1);
    }
    console.log(`\nBackend is running on port ${env.PORT}. Keep this window open.\n`);
  });
  server.requestTimeout = 15 * 60_000; // time for a big file on a slow connection
  const stop = () => {
    server.close();
    stopJobs().then(() => mongoose.disconnect()).finally(() => process.exit(0));
  };
  // "disconnect" is sent when the Windows app that started this server is closed.
  for (const signal of ['SIGINT', 'SIGTERM', 'disconnect']) process.once(signal, stop);
} catch (err) {
  console.error(`\n${err.message}\n`);
  process.exit(1);
}
