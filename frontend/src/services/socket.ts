import { io, Socket } from 'socket.io-client';
import { getTokens } from './api';

const DEFAULT_PROD_BACKEND = 'https://airdial.onrender.com';

function resolveSocketUrl(): string {
  const envUrl = (import.meta.env.VITE_SOCKET_URL || import.meta.env.VITE_API_URL || '').replace(
    /\/+$/,
    ''
  );
  if (envUrl) return envUrl;
  if (typeof window !== 'undefined') {
    if (window.location.hostname.endsWith('.vercel.app')) {
      return DEFAULT_PROD_BACKEND;
    }
    return window.location.origin;
  }
  return '';
}

const SOCKET_URL = resolveSocketUrl();

let socket: Socket | null = null;

export function connectSocket(): Socket | null {
  const { accessToken } = getTokens();
  if (!accessToken) return null;

  if (socket && socket.connected) {
    return socket;
  }

  if (socket) {
    socket.disconnect();
  }

  socket = io(SOCKET_URL, {
    auth: { token: accessToken },
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  });

  return socket;
}

export function getSocket(): Socket | null {
  return socket;
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

