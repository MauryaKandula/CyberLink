import fs from 'node:fs';
import path from 'node:path';
import {
  BLOCKED_FILE_EXT,
  LIMITS,
  sanitizeFileName,
  type CtrlHostMsg,
} from '../../../shared/protocol';

interface ActiveTransfer {
  id: string;
  targetPath: string;
  partPath: string;
  savedAs: string;
  declaredSize: number;
  receivedBytes: number;
  stream: fs.WriteStream;
}

function uniqueFilePath(dir: string, baseName: string): { fullPath: string; fileName: string } {
  const ext = path.extname(baseName);
  const stem = ext ? baseName.slice(0, -ext.length) : baseName;
  let candidate = baseName;
  let idx = 1;
  while (fs.existsSync(path.join(dir, candidate)) || fs.existsSync(path.join(dir, `${candidate}.part`))) {
    candidate = `${stem} (${idx})${ext}`;
    idx++;
  }
  return { fullPath: path.join(dir, candidate), fileName: candidate };
}

export class FileReceiver {
  private current: ActiveTransfer | null = null;

  constructor(
    private readonly getDownloadDir: () => string,
    private readonly sendCtrl: (msg: CtrlHostMsg) => void,
  ) {}

  handleText(raw: string): void {
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const m = msg as Record<string, unknown>;
    const id = typeof m.id === 'string' && m.id.length > 0 && m.id.length <= 64 ? m.id : null;
    if (!id) return;

    if (m.k === 'begin') {
      if (this.current) {
        this.abortCurrent('interrupted');
      }
      const safeName = sanitizeFileName(m.name);
      if (!safeName) {
        this.sendCtrl({ k: 'file.ack', id, ok: false, reason: 'invalid-filename' });
        return;
      }
      if (BLOCKED_FILE_EXT.test(safeName)) {
        this.sendCtrl({ k: 'file.ack', id, ok: false, reason: 'blocked-extension' });
        return;
      }
      const size = typeof m.size === 'number' && Number.isFinite(m.size) && m.size >= 0 ? m.size : -1;
      if (size < 0 || size > LIMITS.maxFileBytes) {
        this.sendCtrl({ k: 'file.ack', id, ok: false, reason: 'size-limit-exceeded' });
        return;
      }

      const dir = this.getDownloadDir();
      try {
        fs.mkdirSync(dir, { recursive: true });
        const { fullPath, fileName } = uniqueFilePath(dir, safeName);
        const partPath = `${fullPath}.part`;
        const stream = fs.createWriteStream(partPath);
        stream.on('error', () => {
          if (this.current?.id === id) {
            this.abortCurrent('write-error');
          }
        });
        this.current = {
          id,
          targetPath: fullPath,
          partPath,
          savedAs: fileName,
          declaredSize: size,
          receivedBytes: 0,
          stream,
        };
      } catch {
        this.sendCtrl({ k: 'file.ack', id, ok: false, reason: 'disk-error' });
      }
      return;
    }

    if (m.k === 'abort') {
      if (this.current?.id === id) {
        this.abortCurrent('aborted');
      }
      return;
    }

    if (m.k === 'end') {
      const cur = this.current;
      if (!cur || cur.id !== id) {
        this.sendCtrl({ k: 'file.ack', id, ok: false, reason: 'no-active-transfer' });
        return;
      }
      this.current = null;
      cur.stream.end(() => {
        try {
          if (cur.receivedBytes !== cur.declaredSize) {
            try { fs.unlinkSync(cur.partPath); } catch { /* ignore */ }
            this.sendCtrl({ k: 'file.ack', id, ok: false, reason: 'size-mismatch' });
            return;
          }
          fs.renameSync(cur.partPath, cur.targetPath);
          this.sendCtrl({ k: 'file.ack', id, ok: true, savedAs: cur.savedAs });
        } catch {
          try { fs.unlinkSync(cur.partPath); } catch { /* ignore */ }
          this.sendCtrl({ k: 'file.ack', id, ok: false, reason: 'rename-failed' });
        }
      });
    }
  }

  handleBinary(data: Uint8Array): void {
    const cur = this.current;
    if (!cur) return;
    if (data.byteLength > 64 * 1024) {
      this.abortCurrent('chunk-too-large');
      return;
    }
    cur.receivedBytes += data.byteLength;
    if (cur.receivedBytes > LIMITS.maxFileBytes || cur.receivedBytes > cur.declaredSize) {
      this.abortCurrent('size-limit-exceeded');
      return;
    }
    cur.stream.write(data);
  }

  private abortCurrent(reason: string): void {
    const cur = this.current;
    if (!cur) return;
    this.current = null;
    const partPath = cur.partPath;
    cur.stream.once('close', () => {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch { /* ignore */ }
    });
    try {
      cur.stream.destroy();
    } catch { /* ignore */ }
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch { /* ignore */ }
    this.sendCtrl({ k: 'file.ack', id: cur.id, ok: false, reason });
  }

  dispose(): void {
    if (this.current) {
      this.abortCurrent('session-closed');
    }
  }
}
