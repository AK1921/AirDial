import mongoose from 'mongoose';
import { env } from './env';

let dbConnected = false;

export async function connectDatabase(uri = env.mongodbUri): Promise<void> {
  mongoose.set('strictQuery', true);

  mongoose.connection.on('connected', () => {
    dbConnected = true;
  });
  mongoose.connection.on('disconnected', () => {
    dbConnected = false;
  });
  mongoose.connection.on('error', (err) => {
    dbConnected = false;
    console.error('[DB] Connection error:', err.message);
  });

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
  });
  dbConnected = true;
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
  dbConnected = false;
}

export function isDatabaseConnected(): boolean {
  return dbConnected && mongoose.connection.readyState === 1;
}

