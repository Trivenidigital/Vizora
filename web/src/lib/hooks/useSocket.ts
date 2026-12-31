import { createContext, createElement, useContext, useEffect, useMemo, useState, useCallback, useRef, type ReactNode } from 'react';
import io, { Socket } from 'socket.io-client';
import { devLog, devWarn } from '@/lib/logger';

export interface UseSocketOptions {
  url?: string;
  autoConnect?: boolean;
  reconnection?: boolean;
  reconnectionDelay?: number;
  reconnectionDelayMax?: number;
  reconnectionAttempts?: number;
  auth?: {
    token?: string;
    organizationId?: string;
  };
}

// Track URLs where reconnection has been exhausted, with time-based expiry for automatic recovery
const reconnectExhaustedFor = new Map<string, number>();

const RECONNECT_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

function isReconnectExhausted(url: string): boolean {
  const exhaustedAt = reconnectExhaustedFor.get(url);
  if (!exhaustedAt) return false;
  if (Date.now() - exhaustedAt > RECONNECT_COOLDOWN_MS) {
    reconnectExhaustedFor.delete(url);
    return false;
  }
  return true;
}

function markReconnectExhausted(url: string): void {
  reconnectExhaustedFor.set(url, Date.now());
}

export interface UseSocketReturn {
  socket: Socket | null;
  isConnected: boolean;
  connectionError: string | null;
  lastMessage: any;
  emit: (event: string, data?: any) => void;
  on: (event: string, callback: (data: any) => void) => () => void;
  once: (event: string, callback: (data: any) => void) => void;
  joinRoom: (room: string) => void;
  leaveRoom: (room: string) => void;
}

interface SocketContextValue extends UseSocketReturn {
  url: string;
  organizationId?: string;
}

const SocketContext = createContext<SocketContextValue | null>(null);

function getDefaultSocketUrl(): string {
  return process.env.NEXT_PUBLIC_SOCKET_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3002');
}

function canUseSharedSocket(options: UseSocketOptions, shared: SocketContextValue | null): shared is SocketContextValue {
  if (!shared || options.autoConnect === false) return false;

  const requestedUrl = options.url ?? getDefaultSocketUrl();
  if (requestedUrl !== shared.url) return false;

  const requestedOrgId = options.auth?.organizationId;
  if (requestedOrgId && shared.organizationId && requestedOrgId !== shared.organizationId) return false;

  return (
    options.reconnection === undefined &&
    options.reconnectionDelay === undefined &&
    options.reconnectionDelayMax === undefined &&
    options.reconnectionAttempts === undefined
  );
}

export function SocketProvider({
  children,
  user,
}: {
  children: ReactNode;
  user?: { organizationId?: string | null } | null;
}) {
  const organizationId = user?.organizationId || undefined;
  const url = getDefaultSocketUrl();
  const socket = useStandaloneSocket({
    url,
    autoConnect: !!organizationId,
    auth: organizationId ? { organizationId } : undefined,
  });
  const value = useMemo<SocketContextValue>(
    () => ({
      ...socket,
      url,
      organizationId,
    }),
    [
      socket.socket,
      socket.isConnected,
      socket.connectionError,
      socket.lastMessage,
      socket.emit,
      socket.on,
      socket.once,
      socket.joinRoom,
      socket.leaveRoom,
      url,
      organizationId,
    ],
  );

  return createElement(SocketContext.Provider, { value }, children);
}

function useStandaloneSocket(options: UseSocketOptions = {}): UseSocketReturn {
  const {
    url = getDefaultSocketUrl(),
    autoConnect = true,
    reconnection = true,
    reconnectionDelay = 1000,
    reconnectionDelayMax = 5000,
    reconnectionAttempts = 5,
    auth,
  } = options;

  const [isConnected, setIsConnected] = useState(false);
  const [lastMessage, setLastMessage] = useState<any>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const hasLoggedErrorRef = useRef(false);

  useEffect(() => {
    if (!autoConnect) return;

    // If reconnection was previously exhausted for this URL (within cooldown), don't create a new socket
    if (isReconnectExhausted(url)) {
      return;
    }

    hasLoggedErrorRef.current = false;

    // Create socket connection with auth
    // withCredentials ensures httpOnly cookies are sent with the WebSocket upgrade request
    const socket = io(url, {
      withCredentials: true,
      reconnection,
      reconnectionDelay,
      reconnectionDelayMax,
      reconnectionAttempts,
      transports: ['websocket', 'polling'],
      auth: auth ? { organizationId: auth.organizationId } : {},
    });

    socketRef.current = socket;
    let throttled = false;

    // Connection event handlers
    socket.on('connect', () => {
      throttled = false;
      setIsConnected(true);
      setConnectionError(null);
      // Clear exhaustion on successful connect
      reconnectExhaustedFor.delete(url);
      if (process.env.NODE_ENV === 'development') {
        devLog('[Socket] Connected:', socket.id);
      }

      // The gateway joins the JWT's organization after authentication.
      // A second client join here races that asynchronous check.
    });

    socket.on('disconnect', (reason) => {
      setIsConnected(false);
      // A server disconnect does not trigger Socket.IO's built-in retry.
      if (throttled && reason === 'io server disconnect' && reconnection) {
        if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = setTimeout(() => {
          if (socketRef.current === socket && !socket.connected) socket.connect();
        }, 61000);
      }
      if (process.env.NODE_ENV === 'development') {
        devLog('[Socket] Disconnected:', reason);
      }
    });

    socket.on('connect_error', (error) => {
      setConnectionError(error.message);
      // Only log the first connect_error per socket instance
      if (!hasLoggedErrorRef.current) {
        hasLoggedErrorRef.current = true;
        if (process.env.NODE_ENV === 'development') {
          devWarn('[Socket] Connection error (retrying):', error.message);
        }
      }
    });

    socket.on('error', (error) => {
      if (error?.message === 'rate_limited') {
        // The message limit carries a detail and keeps the transport open.
        throttled = !error.detail;
        setConnectionError(error.detail || 'Connection rate limit reached');
        devWarn('[Socket] Rate limit reached', error.detail || 'Connection paused');
        return;
      }
      if (process.env.NODE_ENV === 'development') {
        console.error('[Socket] Error:', error);
      }
    });

    // Generic message handler for testing
    socket.on('message', (data) => {
      setLastMessage(data);
    });

    // Handle reconnection exhaustion - log once and stop retrying (auto-recovers after cooldown)
    socket.io.on('reconnect_failed', () => {
      markReconnectExhausted(url);
      if (process.env.NODE_ENV === 'development') {
        devWarn('[Socket] Reconnection exhausted for', url, '— will retry after cooldown');
      }
    });

    return () => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      socket.close();
      socketRef.current = null;
    };
  // Dependencies are intentionally primitives to avoid reconnect loops from object identity changes
  }, [url, autoConnect, reconnection, reconnectionDelay, reconnectionDelayMax, reconnectionAttempts, auth?.organizationId]);

  // Emit event
  const emit = useCallback((event: string, data?: any) => {
    if (socketRef.current && isConnected) {
      socketRef.current.emit(event, data);
    }
  }, [isConnected]);

  // Listen to event
  const on = useCallback((event: string, callback: (data: any) => void) => {
    if (socketRef.current) {
      socketRef.current.on(event, callback);

      // Return unsubscribe function
      return () => {
        if (socketRef.current) {
          socketRef.current.off(event, callback);
        }
      };
    }
    return () => {};
  }, []);

  // Listen to event once
  const once = useCallback((event: string, callback: (data: any) => void) => {
    if (socketRef.current) {
      socketRef.current.once(event, callback);
    }
  }, []);

  // Join a room (e.g., organization room)
  const joinRoom = useCallback((room: string) => {
    if (socketRef.current && isConnected) {
      socketRef.current.emit('join:room', { room });
    }
  }, [isConnected]);

  // Leave a room
  const leaveRoom = useCallback((room: string) => {
    if (socketRef.current && isConnected) {
      socketRef.current.emit('leave:room', { room });
    }
  }, [isConnected]);

  return {
    socket: socketRef.current,
    isConnected,
    connectionError,
    lastMessage,
    emit,
    on,
    once,
    joinRoom,
    leaveRoom,
  };
}

export function useSocket(options: UseSocketOptions = {}): UseSocketReturn {
  const shared = useContext(SocketContext);
  const shouldUseShared = canUseSharedSocket(options, shared);
  const standalone = useStandaloneSocket(shouldUseShared ? { ...options, autoConnect: false } : options);

  return shouldUseShared ? shared : standalone;
}
