import dgram from 'node:dgram';
import { DISCOVERY_UDP_PORT, PROTOCOL_VERSION } from '../../../shared/protocol';

export interface DiscoveryResponderOptions {
  port?: number;
  getInfo: () => {
    hostId: string;
    hostName: string;
    signalPort: number;
    hostVersion: string;
  };
  log?: (...args: unknown[]) => void;
}

/**
 * Responds to local LAN UDP discovery broadcasts (`{"t":"cl.discover","v":1}`)
 * with a minimal, secret-free unicast announcement so paired or new clients on
 * the same subnet can find the host even after DHCP/IP changes.
 */
export class LanDiscoveryResponder {
  private socket: dgram.Socket | null = null;
  private boundPort = 0;

  constructor(private readonly opts: DiscoveryResponderOptions) {}

  get port(): number {
    return this.boundPort;
  }

  async start(): Promise<number> {
    if (this.socket) return this.boundPort;
    const listenPort = this.opts.port ?? DISCOVERY_UDP_PORT;

    return new Promise<number>((resolve) => {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });

      sock.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          this.opts.log?.(`[discovery] UDP port ${listenPort} already in use; LAN discovery disabled.`);
        } else {
          this.opts.log?.(`[discovery] UDP error: ${err.message}`);
        }
        try { sock.close(); } catch { /* ignore */ }
        if (this.socket === sock) this.socket = null;
        this.boundPort = 0;
        resolve(0);
      });

      sock.on('message', (buf, rinfo) => {
        if (buf.byteLength > 256) return;
        let msg: unknown;
        try {
          msg = JSON.parse(buf.toString('utf8'));
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;
        const m = msg as Record<string, unknown>;
        if (m.t !== 'cl.discover' || m.v !== PROTOCOL_VERSION) return;

        const info = this.opts.getInfo();
        const reply = Buffer.from(
          JSON.stringify({
            t: 'cl.announce',
            v: PROTOCOL_VERSION,
            hostId: info.hostId,
            hostName: info.hostName,
            port: info.signalPort,
            protocolVersion: PROTOCOL_VERSION,
            hostVersion: info.hostVersion,
          }),
          'utf8',
        );
        sock.send(reply, rinfo.port, rinfo.address, () => {
          /* ignore send errors */
        });
      });

      sock.bind(listenPort, '0.0.0.0', () => {
        const addr = sock.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : listenPort;
        this.socket = sock;
        resolve(this.boundPort);
      });
    });
  }

  async close(): Promise<void> {
    const sock = this.socket;
    this.socket = null;
    this.boundPort = 0;
    if (!sock) return;
    await new Promise<void>((resolve) => {
      try {
        sock.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
}
