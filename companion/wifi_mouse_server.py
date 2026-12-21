#!/usr/bin/env python3
"""
CYBERLINK // Windows & Cross-Platform 4-Port Companion Receiver (TITAN Engine)

Security & Capabilities:
  - Optional pairing token verification (--pairing-token or auto-generated ephemeral token)
  - UDP 2008: Auto-Discovery ("mouse server search" -> "BC  2<hostname>")
  - UDP 1980: Low-Latency Pointer Tracking ("m <dx> <dy>" / "mos m <dx> <dy>")
  - TCP 1978: Control (clicks, wheel, drag, keys, utf8text, media, browser, opt-in power)
  - HTTP 1979: Real system telemetry (/api/system/telemetry), multi-monitor list (/api/monitors),
               GPU capability probe (nvidia-smi / NVENC check), and optional MJPEG stream (--enable-screen)

Install:
  pip install -r companion/requirements.txt

Usage:
  python companion/wifi_mouse_server.py
  python companion/wifi_mouse_server.py --enable-screen --monitor 1
  python companion/wifi_mouse_server.py --allow-power     # Trusted private LAN only!
"""

import argparse
import io
import json
import os
import platform
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    import pyautogui  # type: ignore
except ImportError:
    pyautogui = None

try:
    import psutil  # type: ignore
except ImportError:
    psutil = None

if pyautogui is not None:
    pyautogui.FAILSAFE = True
    pyautogui.PAUSE = 0

KEY_MAP = {
    "RTN": "enter", "RETURN": "enter", "BACK": "backspace", "BACKSPACE": "backspace",
    "ESC": "esc", "TAB": "tab", "SPACE": "space", "LWIN": "win", "WIN": "win",
    "CTRL": "ctrl", "ALT": "alt", "SHIFT": "shift", "UP": "up", "DOWN": "down",
    "LEFT": "left", "RIGHT": "right", "DEL": "delete", "DELETE": "delete",
    "PGUP": "pageup", "PGDN": "pagedown", "INS": "insert", "HOME": "home",
    "END": "end", "CAPSLOCK": "capslock",
}

MEDIA_KEY_MAP = {
    "play": "playpause", "next": "nexttrack", "prev": "prevtrack",
    "mute": "volumemute", "stop": "stop", "volup": "volumeup", "voldown": "volumedown",
}

BROWSER_SHORTCUTS = {
    "back": ("alt", "left"), "forward": ("alt", "right"), "refresh": ("f5",),
    "home": ("alt", "home"), "newtab": ("ctrl", "t"), "closetab": ("ctrl", "w"),
}

ACTIVE_SESSIONS_LOCK = threading.Lock()
ACTIVE_SESSIONS: dict[str, dict] = {}
STATE_LOCK = threading.Lock()
RUNTIME_STATE = {"monitor_index": 1}


def detect_gpu_capabilities() -> dict:
    """Detects real NVIDIA GPU / NVENC availability via nvidia-smi if present."""
    nvsmi = shutil.which("nvidia-smi")
    if not nvsmi:
        return {"vendor": "unknown", "nvencLikely": False, "gpus": [], "source": "unavailable"}
    try:
        out = subprocess.check_output(
            [nvsmi, "--query-gpu=name,memory.total,utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits"],
            stderr=subprocess.DEVNULL,
            timeout=2,
            text=True,
        ).strip()
        gpus = []
        for line in out.splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) >= 4:
                gpus.append({
                    "name": parts[0],
                    "vramTotalMb": int(parts[1]) if parts[1].isdigit() else None,
                    "utilizationPct": int(parts[2]) if parts[2].isdigit() else None,
                    "temperatureC": int(parts[3]) if parts[3].isdigit() else None,
                })
        return {
            "vendor": "nvidia" if gpus else "unknown",
            "nvencLikely": len(gpus) > 0,
            "gpus": gpus,
            "source": "nvidia-smi",
        }
    except Exception:
        return {"vendor": "unknown", "nvencLikely": False, "gpus": [], "source": "error"}


def get_monitors_info() -> list[dict]:
    try:
        import mss
        with mss.mss() as sct:
            return [
                {
                    "index": idx,
                    "left": m.get("left", 0),
                    "top": m.get("top", 0),
                    "width": m.get("width", 0),
                    "height": m.get("height", 0),
                    "isAllVirtual": idx == 0,
                }
                for idx, m in enumerate(sct.monitors)
            ]
    except Exception:
        if pyautogui is not None:
            w, h = pyautogui.size()
            return [{"index": 1, "left": 0, "top": 0, "width": w, "height": h, "isAllVirtual": False}]
        return []


def collect_system_telemetry() -> dict:
    mem_used_pct = None
    cpu_pct = None
    if psutil is not None:
        cpu_pct = psutil.cpu_percent(interval=None)
        mem_used_pct = psutil.virtual_memory().percent
    return {
        "hostname": socket.gethostname(),
        "os": platform.system(),
        "release": platform.release(),
        "arch": platform.machine(),
        "cpuPercent": cpu_pct,
        "memoryPercent": mem_used_pct,
        "psutilInstalled": psutil is not None,
        "gpu": detect_gpu_capabilities(),
        "monitors": get_monitors_info(),
        "activeSessions": len(ACTIVE_SESSIONS),
        "timestamp": int(time.time() * 1000),
    }


def run_power_command(cmd: str) -> None:
    system = platform.system().lower()
    if system == "windows":
        mapping = {
            "shutdown": ["shutdown", "/s", "/t", "5"],
            "reboot": ["shutdown", "/r", "/t", "5"],
            "logoff": ["shutdown", "/l"],
            "hibernate": ["shutdown", "/h"],
            "lock": ["rundll32.exe", "user32.dll,LockWorkStation"],
            "sleep": ["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"],
        }
    elif system == "darwin":
        mapping = {"sleep": ["pmset", "sleepnow"], "lock": ["pmset", "displaysleepnow"]}
    else:
        mapping = {
            "shutdown": ["systemctl", "poweroff"],
            "reboot": ["systemctl", "reboot"],
            "sleep": ["systemctl", "suspend"],
            "hibernate": ["systemctl", "hibernate"],
            "lock": ["loginctl", "lock-session"],
        }
    argv = mapping.get(cmd)
    if argv:
        subprocess.Popen(argv, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def udp_discovery_server(bind_host: str, port: int) -> None:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((bind_host, port))
    reply = f"BC  2{socket.gethostname() or 'DESKTOP-PC'}".encode("utf-8", errors="ignore")
    while True:
        data, addr = sock.recvfrom(1024)
        if b"mouse server search" in data:
            sock.sendto(reply, addr)


def parse_udp_pointer_packet(line: str, required_token: str | None) -> tuple[float, float] | None:
    """Validates optional token prefix ('tok:<token> m <dx> <dy>') and clamps deltas."""
    cleaned = line.strip()
    if required_token is not None:
        if not cleaned.startswith("tok:"):
            return None
        rest = cleaned[4:].split(" ", 1)
        if len(rest) < 2 or not secrets.compare_digest(rest[0], required_token):
            return None
        cleaned = rest[1].strip()
    if cleaned.startswith("mos m "):
        cleaned = "m " + cleaned[6:]
    parts = cleaned.split()
    if len(parts) >= 3 and parts[0] == "m":
        try:
            dx = max(-500.0, min(500.0, float(parts[1])))
            dy = max(-500.0, min(500.0, float(parts[2])))
            return (dx, dy)
        except ValueError:
            return None
    return None


def udp_pointer_server(bind_host: str, port: int, required_token: str | None) -> None:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind((bind_host, port))
    while True:
        raw, _ = sock.recvfrom(1024)
        delta = parse_udp_pointer_packet(raw.decode("utf-8", errors="ignore"), required_token)
        if delta is not None and pyautogui is not None:
            pyautogui.moveRel(delta[0], delta[1], _pause=False)


def handle_tcp_command(cmd: str, allow_power: bool) -> None:
    if cmd == "mos  1c":
        pyautogui.click()
    elif cmd == "mos  5R l d":
        pyautogui.mouseDown(button="left")
    elif cmd == "mos  5R l u":
        pyautogui.mouseUp(button="left")
    elif cmd == "mos  5R r u":
        pyautogui.rightClick()
    elif cmd == "mos  5R m u":
        pyautogui.middleClick()
    elif cmd == "mos  3w 1":
        pyautogui.scroll(-120)
    elif cmd == "mos  3w 2":
        pyautogui.scroll(120)
    elif cmd == "drag start":
        pyautogui.mouseDown(button="left")
    elif cmd == "drag end":
        pyautogui.mouseUp(button="left")
    elif cmd.startswith("drag "):
        parts = cmd.split()
        if len(parts) >= 3:
            try:
                pyautogui.moveRel(float(parts[1]), float(parts[2]), _pause=False)
            except ValueError:
                pass
    elif cmd.startswith("utf8text "):
        text = cmd[9:][:512]
        if text:
            pyautogui.write(text)
    elif cmd.startswith("key [R] "):
        parts = cmd.split()
        if len(parts) >= 4:
            mapped = KEY_MAP.get(parts[2].upper(), parts[2].lower())
            if parts[3].lower() == "d":
                pyautogui.keyDown(mapped)
            elif parts[3].lower() == "u":
                pyautogui.keyUp(mapped)
    elif cmd.startswith("media "):
        key = MEDIA_KEY_MAP.get(cmd[6:].strip().lower())
        if key:
            pyautogui.press(key)
    elif cmd.startswith("browser "):
        combo = BROWSER_SHORTCUTS.get(cmd[8:].strip().lower())
        if combo:
            pyautogui.press(combo[0]) if len(combo) == 1 else pyautogui.hotkey(*combo)
    elif cmd.startswith("system "):
        action = cmd[7:].strip().lower()
        if action in ("shutdown", "reboot", "sleep", "hibernate", "logoff", "lock"):
            if allow_power:
                run_power_command(action)
            else:
                print(f"[SAFE MODE] Ignored 'system {action}' (restart with --allow-power to enable)")


def handle_tcp_client(conn: socket.socket, addr: tuple, allow_power: bool, required_token: str | None) -> None:
    sid = f"{addr[0]}:{addr[1]}"
    authorized = required_token is None
    with ACTIVE_SESSIONS_LOCK:
        ACTIVE_SESSIONS[sid] = {"ip": addr[0], "connectedAt": int(time.time()), "authorized": authorized}
    banner = f"system {platform.system().lower()} {platform.release()}\n".encode("utf-8", errors="ignore")
    with conn:
        try:
            conn.sendall(banner)
            if not authorized:
                conn.sendall(b"auth required\n")
            for line in conn.makefile("r", encoding="utf-8", errors="ignore"):
                cmd = line.strip()
                if not cmd:
                    continue
                if cmd.startswith("auth "):
                    supplied = cmd[5:].strip()
                    if required_token and secrets.compare_digest(supplied, required_token):
                        authorized = True
                        with ACTIVE_SESSIONS_LOCK:
                            ACTIVE_SESSIONS[sid]["authorized"] = True
                        conn.sendall(b"auth ok\n")
                    else:
                        conn.sendall(b"auth denied\n")
                    continue
                if cmd == "disconnect":
                    break
                if not authorized:
                    conn.sendall(b"auth required\n")
                    continue
                handle_tcp_command(cmd, allow_power)
        except OSError:
            pass
        finally:
            with ACTIVE_SESSIONS_LOCK:
                ACTIVE_SESSIONS.pop(sid, None)


def tcp_control_server(bind_host: str, port: int, allow_power: bool, required_token: str | None) -> None:
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((bind_host, port))
    srv.listen(8)
    while True:
        conn, addr = srv.accept()
        threading.Thread(
            target=handle_tcp_client, args=(conn, addr, allow_power, required_token), daemon=True
        ).start()


def start_http_server(
    bind_host: str,
    port: int,
    enable_screen: bool,
    monitor_index: int,
    fps: int,
    scale: float,
    quality: int,
    allow_power: bool,
    allowed_origin: str,
    auth_token: str | None,
) -> None:
    frame_delay = 1.0 / max(1, min(60, fps))
    safe_scale = max(0.25, min(1.0, scale))
    safe_quality = max(30, min(92, quality))
    with STATE_LOCK:
        RUNTIME_STATE["monitor_index"] = monitor_index

    class CyberLinkHttpHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args) -> None:
            return

        def _apply_cors(self) -> None:
            origin = self.headers.get("Origin", "").rstrip("/")
            if allowed_origin and origin == allowed_origin.rstrip("/"):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Headers", "Content-Type,Authorization")
                self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")

        def _is_authorized(self) -> bool:
            if not auth_token:
                return True
            header = self.headers.get("Authorization", "")
            if header.startswith("Bearer ") and secrets.compare_digest(header[7:].strip(), auth_token):
                return True
            return False

        def _send_json(self, code: int, payload: dict) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self._apply_cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> dict:
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > 65536:
                    return {}
                return json.loads(self.rfile.read(length).decode("utf-8", errors="ignore"))
            except Exception:
                return {}

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._apply_cors()
            self.end_headers()

        def do_GET(self) -> None:
            if self.path == "/api/health":
                self._send_json(200, {
                    "status": "ok",
                    "engine": "cyberlink-titan",
                    "tokenRequired": auth_token is not None,
                    "screenEnabled": enable_screen,
                    "allowPower": allow_power,
                    "activeMonitor": RUNTIME_STATE["monitor_index"],
                    "activeSessions": len(ACTIVE_SESSIONS),
                })
                return

            if not self._is_authorized():
                self._send_json(401, {"error": "Unauthorized"})
                return

            if self.path == "/api/system/telemetry":
                self._send_json(200, collect_system_telemetry())
                return

            if self.path == "/api/monitors":
                self._send_json(200, {
                    "monitors": get_monitors_info(),
                    "activeMonitor": RUNTIME_STATE["monitor_index"],
                })
                return

            if self.path == "/api/screen/info":
                w, h = pyautogui.size() if pyautogui is not None else (0, 0)
                self._send_json(200, {
                    "width": w,
                    "height": h,
                    "fps": fps,
                    "scale": safe_scale,
                    "quality": safe_quality,
                    "activeMonitor": RUNTIME_STATE["monitor_index"],
                    "format": "MJPEG (fallback; use WebRTC H.264/NVENC for 1080p60+)",
                    "streamEnabled": enable_screen,
                    "streamEndpoint": "/api/screen/stream",
                })
                return

            if self.path == "/api/screen/stream" and enable_screen:
                try:
                    import mss
                    from PIL import Image
                except ImportError:
                    self._send_json(501, {"error": "Install mss and pillow for MJPEG fallback streaming."})
                    return
                self.send_response(200)
                self._apply_cors()
                self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                with mss.mss() as sct:
                    while True:
                        try:
                            with STATE_LOCK:
                                req_idx = RUNTIME_STATE["monitor_index"]
                            idx = req_idx if 0 <= req_idx < len(sct.monitors) else 1
                            shot = sct.grab(sct.monitors[idx])
                            img = Image.frombytes("RGB", shot.size, shot.rgb)
                            if safe_scale < 0.99:
                                img = img.resize(
                                    (max(1, int(img.width * safe_scale)), max(1, int(img.height * safe_scale))),
                                    Image.BILINEAR,
                                )
                            buf = io.BytesIO()
                            img.save(buf, format="JPEG", quality=safe_quality)
                            jpeg = buf.getvalue()
                            self.wfile.write(
                                b"--frame\r\nContent-Type: image/jpeg\r\n"
                                + f"Content-Length: {len(jpeg)}\r\n\r\n".encode("ascii")
                                + jpeg + b"\r\n"
                            )
                            self.wfile.flush()
                            time.sleep(frame_delay)
                        except (BrokenPipeError, ConnectionResetError, OSError):
                            break
                return

            self._send_json(404, {"error": "Not found"})

        def do_POST(self) -> None:
            if not self._is_authorized():
                self._send_json(401, {"error": "Unauthorized"})
                return

            body = self._read_json()

            if self.path == "/api/monitor/select":
                monitors = get_monitors_info()
                try:
                    idx = int(body.get("monitorIndex", 1))
                except (TypeError, ValueError):
                    self._send_json(400, {"error": "Invalid monitorIndex"})
                    return
                if monitors and not any(m["index"] == idx for m in monitors):
                    self._send_json(400, {"error": "Monitor index out of range", "monitors": monitors})
                    return
                with STATE_LOCK:
                    RUNTIME_STATE["monitor_index"] = idx
                self._send_json(200, {"status": "ok", "activeMonitor": idx})
                return

            if self.path == "/api/touch/action":
                if pyautogui is None:
                    self._send_json(501, {"error": "pyautogui not installed"})
                    return
                w, h = pyautogui.size()
                norm_x = body.get("normX")
                norm_y = body.get("normY")
                if isinstance(norm_x, (int, float)) and isinstance(norm_y, (int, float)):
                    x = int(max(0.0, min(1.0, float(norm_x))) * max(1, w - 1))
                    y = int(max(0.0, min(1.0, float(norm_y))) * max(1, h - 1))
                else:
                    x = int(max(0, min(w - 1, float(body.get("x", w // 2)))))
                    y = int(max(0, min(h - 1, float(body.get("y", h // 2)))))
                action = str(body.get("action", "click")).lower()
                if action == "move":
                    pyautogui.moveTo(x, y, _pause=False)
                elif action in ("right", "rightclick"):
                    pyautogui.rightClick(x, y, _pause=False)
                elif action in ("double", "doubleclick"):
                    pyautogui.doubleClick(x, y, _pause=False)
                else:
                    pyautogui.click(x, y, _pause=False)
                self._send_json(200, {"status": "ok", "x": x, "y": y, "action": action})
                return

            self._send_json(404, {"error": "Not found"})

    httpd = ThreadingHTTPServer((bind_host, port), CyberLinkHttpHandler)
    print(f"[CYBERLINK TITAN] HTTP telemetry/control active on http://{bind_host}:{port}")
    httpd.serve_forever()


def main() -> None:
    parser = argparse.ArgumentParser(description="CYBERLINK TITAN 4-Port Windows/Desktop Companion")
    parser.add_argument("--bind", default="0.0.0.0")
    parser.add_argument("--discovery-port", type=int, default=2008)
    parser.add_argument("--pointer-port", type=int, default=1980)
    parser.add_argument("--tcp-port", type=int, default=1978)
    parser.add_argument("--http-port", type=int, default=1979)
    parser.add_argument("--monitor", type=int, default=1, help="Monitor index for capture (1=primary)")
    parser.add_argument("--enable-screen", action="store_true", help="Enable MJPEG fallback stream")
    parser.add_argument("--allow-power", action="store_true", help="Enable remote OS power commands")
    parser.add_argument("--require-token", action="store_true", help="Require explicit pairing token on TCP/HTTP")
    parser.add_argument("--pairing-token", default="", help="Custom pairing token (implies --require-token)")
    parser.add_argument("--fps", type=int, default=20)
    parser.add_argument("--scale", type=float, default=0.75, help="MJPEG downscale factor (0.25-1.0)")
    parser.add_argument("--quality", type=int, default=68, help="MJPEG JPEG quality (30-92)")
    parser.add_argument("--allowed-origin", default="", help="Optional single browser origin allowed for HTTP CORS")
    parser.add_argument("--selftest", action="store_true", help="Run non-network packet/auth checks and exit")
    args = parser.parse_args()

    if args.selftest:
        assert parse_udp_pointer_packet("m 12.5 -4", None) == (12.5, -4.0)
        assert parse_udp_pointer_packet("m 12.5 -4", "secret123") is None
        assert parse_udp_pointer_packet("tok:wrong m 1 2", "secret123") is None
        assert parse_udp_pointer_packet("tok:secret123 m 12 -6", "secret123") == (12.0, -6.0)
        assert parse_udp_pointer_packet("m 9999 -9999", None) == (500.0, -500.0)
        print("[CYBERLINK TITAN] selftest OK")
        return

    if pyautogui is None:
        print("Missing dependency: pyautogui. Install with: pip install -r companion/requirements.txt", file=sys.stderr)
        sys.exit(1)

    token = None
    if args.pairing_token:
        token = args.pairing_token
    elif args.require_token:
        token = secrets.token_urlsafe(12)

    gpu = detect_gpu_capabilities()
    print(
        f"[CYBERLINK TITAN] Ready on {args.bind} | UDP:{args.discovery_port}/{args.pointer_port} "
        f"| TCP:{args.tcp_port} | HTTP:{args.http_port} | GPU:{gpu['vendor']} (NVENC:{gpu['nvencLikely']}) "
        f"| Power:{'ENABLED' if args.allow_power else 'SAFE-MODE'} | Token:{'REQUIRED' if token else 'OFF'}"
    )
    if token:
        print(f"[CYBERLINK TITAN] Pairing token (keep private): {token}")

    threading.Thread(target=udp_discovery_server, args=(args.bind, args.discovery_port), daemon=True).start()
    threading.Thread(target=udp_pointer_server, args=(args.bind, args.pointer_port, token), daemon=True).start()
    threading.Thread(
        target=start_http_server,
        args=(
            args.bind,
            args.http_port,
            args.enable_screen,
            args.monitor,
            args.fps,
            args.scale,
            args.quality,
            args.allow_power,
            args.allowed_origin,
            token,
        ),
        daemon=True,
    ).start()

    try:
        tcp_control_server(args.bind, args.tcp_port, args.allow_power, token)
    except KeyboardInterrupt:
        print("\n[CYBERLINK TITAN] Clean shutdown complete.")


if __name__ == "__main__":
    main()
