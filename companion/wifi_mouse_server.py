#!/usr/bin/env python3
"""
CYBERDECK 2077 — Standalone 4-Port WiFi Mouse Compatible PC Receiver

Channels:
  - UDP 2008: Auto-Discovery ("mouse server search" -> "BC  2<hostname>")
  - UDP 1980: Low-Latency Pointer Tracking ("m <dx> <dy>" / "mos m <dx> <dy>")
  - TCP 1978: Reliable Control (clicks, wheel, drag, keys, utf8text, media, browser, opt-in power)
  - HTTP 1979: Optional screen resolution info & MJPEG stream (--enable-screen)

Install dependencies:
  pip install pyautogui
  # Optional for --enable-screen:
  pip install mss pillow

Usage:
  python companion/wifi_mouse_server.py
  python companion/wifi_mouse_server.py --enable-screen
  python companion/wifi_mouse_server.py --allow-power   # Trusted LAN only!
"""

import argparse
import io
import json
import os
import platform
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    import pyautogui
except ImportError:
    print("Missing dependency: pyautogui. Install with: pip install pyautogui", file=sys.stderr)
    sys.exit(1)

pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0

KEY_MAP = {
    "RTN": "enter",
    "RETURN": "enter",
    "BACK": "backspace",
    "BACKSPACE": "backspace",
    "ESC": "esc",
    "TAB": "tab",
    "SPACE": "space",
    "LWIN": "win",
    "WIN": "win",
    "CTRL": "ctrl",
    "ALT": "alt",
    "SHIFT": "shift",
    "UP": "up",
    "DOWN": "down",
    "LEFT": "left",
    "RIGHT": "right",
    "DEL": "delete",
    "DELETE": "delete",
    "PGUP": "pageup",
    "PGDN": "pagedown",
    "INS": "insert",
    "HOME": "home",
    "END": "end",
    "CAPSLOCK": "capslock",
}

MEDIA_KEY_MAP = {
    "play": "playpause",
    "next": "nexttrack",
    "prev": "prevtrack",
    "mute": "volumemute",
    "stop": "stop",
    "volup": "volumeup",
    "voldown": "volumedown",
}

BROWSER_SHORTCUTS = {
    "back": ("alt", "left"),
    "forward": ("alt", "right"),
    "refresh": ("f5",),
    "home": ("alt", "home"),
    "newtab": ("ctrl", "t"),
    "closetab": ("ctrl", "w"),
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
        mapping = {
            "sleep": ["pmset", "sleepnow"],
            "lock": ["pmset", "displaysleepnow"],
        }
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
    hostname = socket.gethostname() or "DESKTOP-PC"
    reply = f"BC  2{hostname}".encode("utf-8", errors="ignore")
    while True:
        data, addr = sock.recvfrom(1024)
        if b"mouse server search" in data:
            sock.sendto(reply, addr)


def udp_pointer_server(bind_host: str, port: int) -> None:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind((bind_host, port))
    while True:
        raw, _ = sock.recvfrom(1024)
        line = raw.decode("utf-8", errors="ignore").strip()
        if line.startswith("mos m "):
            line = "m " + line[6:]
        parts = line.split()
        if len(parts) >= 3 and parts[0] == "m":
            try:
                dx = max(-500.0, min(500.0, float(parts[1])))
                dy = max(-500.0, min(500.0, float(parts[2])))
                pyautogui.moveRel(dx, dy, _pause=False)
            except ValueError:
                continue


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
            token = parts[2].upper()
            phase = parts[3].lower()
            mapped = KEY_MAP.get(token, token.lower())
            if phase == "d":
                pyautogui.keyDown(mapped)
            elif phase == "u":
                pyautogui.keyUp(mapped)
    elif cmd.startswith("media "):
        key = MEDIA_KEY_MAP.get(cmd[6:].strip().lower())
        if key:
            pyautogui.press(key)
    elif cmd.startswith("browser "):
        combo = BROWSER_SHORTCUTS.get(cmd[8:].strip().lower())
        if combo:
            if len(combo) == 1:
                pyautogui.press(combo[0])
            else:
                pyautogui.hotkey(*combo)
    elif cmd.startswith("system "):
        action = cmd[7:].strip().lower()
        if action in ("shutdown", "reboot", "sleep", "hibernate", "logoff", "lock"):
            if allow_power:
                run_power_command(action)
            else:
                print(f"[SAFE MODE] Ignored 'system {action}' (restart with --allow-power to enable)")


def handle_tcp_client(conn: socket.socket, allow_power: bool) -> None:
    banner = f"system {platform.system().lower()} {platform.release()}\n".encode("utf-8", errors="ignore")
    with conn:
        try:
            conn.sendall(banner)
            for line in conn.makefile("r", encoding="utf-8", errors="ignore"):
                cmd = line.strip()
                if cmd:
                    handle_tcp_command(cmd, allow_power)
        except OSError:
            return


def tcp_control_server(bind_host: str, port: int, allow_power: bool) -> None:
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind((bind_host, port))
    srv.listen(8)
    while True:
        conn, _ = srv.accept()
        threading.Thread(target=handle_tcp_client, args=(conn, allow_power), daemon=True).start()


def start_http_stream_server(bind_host: str, port: int, fps: int = 12) -> None:
    try:
        import mss
        from PIL import Image
    except ImportError:
        print(
            "Screen streaming requires mss and pillow. Install with: pip install mss pillow",
            file=sys.stderr,
        )
        return

    screen_w, screen_h = pyautogui.size()
    frame_delay = 1.0 / max(1, min(30, fps))

    class StreamHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args) -> None:
            return

        def do_GET(self) -> None:
            if self.path == "/api/screen/info":
                body = json.dumps(
                    {
                        "width": screen_w,
                        "height": screen_h,
                        "fps": fps,
                        "format": "MJPEG",
                        "streamEndpoint": "/api/screen/stream",
                    }
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if self.path == "/api/screen/stream":
                self.send_response(200)
                self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                with mss.mss() as sct:
                    monitor = sct.monitors[1]
                    while True:
                        try:
                            shot = sct.grab(monitor)
                            img = Image.frombytes("RGB", shot.size, shot.rgb)
                            buf = io.BytesIO()
                            img.save(buf, format="JPEG", quality=60)
                            jpeg = buf.getvalue()
                            self.wfile.write(
                                b"--frame\r\n"
                                b"Content-Type: image/jpeg\r\n"
                                + f"Content-Length: {len(jpeg)}\r\n\r\n".encode("ascii")
                                + jpeg
                                + b"\r\n"
                            )
                            self.wfile.flush()
                            time.sleep(frame_delay)
                        except (BrokenPipeError, ConnectionResetError, OSError):
                            break
                return

            self.send_response(404)
            self.end_headers()

    httpd = ThreadingHTTPServer((bind_host, port), StreamHandler)
    print(f"[CYBERDECK] HTTP screen stream active on http://{bind_host}:{port}/api/screen/stream")
    httpd.serve_forever()


def main() -> None:
    parser = argparse.ArgumentParser(description="CYBERDECK 2077 4-Port PC Companion Receiver")
    parser.add_argument("--bind", default="0.0.0.0", help="Bind IP address (default: 0.0.0.0)")
    parser.add_argument("--discovery-port", type=int, default=2008)
    parser.add_argument("--pointer-port", type=int, default=1980)
    parser.add_argument("--tcp-port", type=int, default=1978)
    parser.add_argument("--http-port", type=int, default=1979)
    parser.add_argument("--enable-screen", action="store_true", help="Enable HTTP MJPEG screen stream")
    parser.add_argument("--allow-power", action="store_true", help="Allow remote shutdown/reboot/sleep commands")
    parser.add_argument("--fps", type=int, default=12, help="MJPEG stream FPS (default: 12)")
    args = parser.parse_args()

    print(
        f"[CYBERDECK 2077] Starting receiver on {args.bind} "
        f"(UDP:{args.discovery_port}, UDP:{args.pointer_port}, TCP:{args.tcp_port}, "
        f"HTTP:{args.http_port if args.enable_screen else 'off'}, "
        f"power:{'ENABLED' if args.allow_power else 'safe-mode'})"
    )

    threading.Thread(
        target=udp_discovery_server,
        args=(args.bind, args.discovery_port),
        daemon=True,
    ).start()
    threading.Thread(
        target=udp_pointer_server,
        args=(args.bind, args.pointer_port),
        daemon=True,
    ).start()
    if args.enable_screen:
        threading.Thread(
            target=start_http_stream_server,
            args=(args.bind, args.http_port, args.fps),
            daemon=True,
        ).start()

    try:
        tcp_control_server(args.bind, args.tcp_port, args.allow_power)
    except KeyboardInterrupt:
        print("\n[CYBERDECK 2077] Shutting down cleanly.")


if __name__ == "__main__":
    main()
