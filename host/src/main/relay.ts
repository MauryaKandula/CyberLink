import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import type { SignalingCore, VirtualSocket } from './signaling';
import type { HostIdentity } from './types';

type RelayInbound =
  | { t: 'relay.open'; connId: string }
  | { t: 'relay.msg'; connId: string; m: unknown }
  | { t: 'relay.close'; connId: string };

export class RelayClient extends EventEmitter {
  private ws: WebSocket | null = null;
  private url = '';
  private stopped = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private lastPongAt = 0;
  private backoffMs = 1000;
  private readonly conns = new Map<string, {
    onMsg: Array<(raw: string) => void>;
    onClose: Array<() => void>;
  }>();

  constructor(
    private readonly signaling: SignalingCore,
    private readonly getIdentity: () => HostIdentity,
  ) {
    super();
  }

  get status(): 'disabled' | 'connecting' | 'connected' | 'reconnecting' {
    if (!this.url) return 'disabled';
    if (this.ws?.readyState === WebSocket.OPEN) return 'connected';
    if (this.reconnectTimer) return 'reconnecting';
    return 'connecting';
  }

  configure(relayUrl: string): void {
    const clean = relayUrl.trim();
    if (clean === this.url) return;
    this.stop();
    this.url = clean;
    this.stopped = false;
    this.backoffMs = 1000;
    if (this.url) {
      this.connect();
    } else {
      this.emit('status', 'disabled');
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const [, conn] of this.conns) {
      for (const cb of conn.onClose) cb();
    }
    this.conns.clear();
    if (this.ws) {
      try { this.ws.close(); } catch { /* ignore */ }
      this.ws = null;
    }
  }

  private connect(): void {
    if (this.stopped || !this.url) return;
    this.emit('status', 'connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.on('open', () => {
      this.backoffMs = 1000;
      this.lastPongAt = Date.now();
      const id = this.getIdentity();
      ws.send(JSON.stringify({
        t: 'relay.host',
        hostId: id.hostId,
        hostKey: id.hostKey,
      }));
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(() => {
        if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
        if (Date.now() - this.lastPongAt > 35_000) {
          try { ws.terminate(); } catch { /* ignore */ }
          return;
        }
        try { ws.ping(); } catch { /* ignore */ }
      }, 15_000);
      if (typeof this.heartbeatTimer.unref === 'function') this.heartbeatTimer.unref();
      this.emit('status', 'connected');
    });

    ws.on('pong', () => {
      this.lastPongAt = Date.now();
    });

    ws.on('message', (data) => {
      this.lastPongAt = Date.now();
      let msg: RelayInbound;
      try {
        msg = JSON.parse(typeof data === 'string' ? data : data.toString('utf8')) as RelayInbound;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.t === 'relay.open' && typeof msg.connId === 'string') {
        this.openVirtualConn(msg.connId);
      } else if (msg.t === 'relay.msg' && typeof msg.connId === 'string' && msg.m !== undefined) {
        const c = this.conns.get(msg.connId);
        if (c) {
          const raw = typeof msg.m === 'string' ? msg.m : JSON.stringify(msg.m);
          for (const cb of c.onMsg) cb(raw);
        }
      } else if (msg.t === 'relay.close' && typeof msg.connId === 'string') {
        const c = this.conns.get(msg.connId);
        if (c) {
          this.conns.delete(msg.connId);
          for (const cb of c.onClose) cb();
        }
      }
    });

    ws.on('close', () => {
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      for (const [, conn] of this.conns) {
        for (const cb of conn.onClose) cb();
      }
      this.conns.clear();
      this.ws = null;
      if (!this.stopped && this.url) {
        this.scheduleReconnect();
      }
    });

    ws.on('error', () => {
      // close event handles cleanup and reconnect
    });
  }

  private openVirtualConn(connId: string): void {
    const entry = {
      onMsg: [] as Array<(raw: string) => void>,
      onClose: [] as Array<() => void>,
    };
    this.conns.set(connId, entry);

    const vs: VirtualSocket = {
      transport: 'relay',
      remoteAddr: `relay:${connId}`,
      send: (data: string) => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          let m: unknown = data;
          try {
            m = JSON.parse(data);
          } catch {
            // send raw string if non-JSON
          }
          this.ws.send(JSON.stringify({ t: 'relay.msg', connId, m }));
        }
      },
      close: () => {
        if (this.conns.delete(connId)) {
          if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ t: 'relay.close', connId }));
          }
          for (const cb of entry.onClose) cb();
        }
      },
      onMessage: (cb) => entry.onMsg.push(cb),
      onClose: (cb) => entry.onClose.push(cb),
    };

    this.signaling.handleVirtualConnection(vs);
  }

  private scheduleReconnect(): void {
    if (this.stopped || !this.url || this.reconnectTimer) return;
    this.emit('status', 'reconnecting');
    const delay = this.backoffMs;
    this.backoffMs = Math.min(30_000, this.backoffMs * 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}
