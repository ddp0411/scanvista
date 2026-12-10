#!/usr/bin/env python3
"""
Masibus 85XX+ 16/24-channel scanner - RS485 (Modbus RTU) data logger
==================================================================

Reads all 24 channel PVs (plus ambient) from a Masibus 85XX+ scanner through a
USB-to-RS485 converter, shows them live, logs them to a daily CSV file and can
forward every reading to another platform (HTTP POST and/or a local JSON API).

Register map used (from the 85XX+ user manual, Issue 17, section 10.3):
  * Input registers 30001-30024  : Channel 1-24 PV, 16-bit integer (no decimal point)
  * Input register  30025        : Ambient PV
  * Input registers 32001-32048  : Channel 1-24 PV as "swap float" (2 registers each)
  * Function code 04 (Read Input Registers). 3xxxx -> protocol address xxxx-1,
    so 30001 = address 0 and 32001 = address 2000.
  * Abnormal integer values: 32764 Skip, 32765 UNDER, 32766 OVER, 32767 OPEN.
Factory comm defaults (manual Table 19): Unit ID 1, 19200 baud, Odd parity, 1 stop bit.

Dependencies: pyserial (required), openpyxl (for Excel export)
  pip install pyserial openpyxl

Usage:
  python masibus_logger.py              -> window (GUI)
  python masibus_logger.py --nogui      -> console mode, uses logger_config.json
  python masibus_logger.py --detect     -> only search for the scanner's settings
  python masibus_logger.py --channels 16 -> set a 16-channel model (saved in config)
  python masibus_logger.py --export-xlsx logs/scanner_2026-12-10.csv  -> Excel file
"""

import argparse
import csv
import json
import math
import os
import queue
import struct
import sys
import threading
import time
import urllib.request
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    import serial
    import serial.tools.list_ports
except ImportError:  # pragma: no cover
    print("pyserial is not installed. Run:  pip install pyserial")
    sys.exit(1)

APP_DIR = os.path.dirname(os.path.abspath(sys.argv[0]))
CONFIG_PATH = os.path.join(APP_DIR, "logger_config.json")
NUM_CH = 24          # max channels supported by the register map
CHANNEL_COUNTS = [16, 24]

# Masibus parity options (manual Table 19 / Table 66), in the scanner's own order.
PARITY_OPTIONS = [
    ("None, 2 stop bits", serial.PARITY_NONE, serial.STOPBITS_TWO),
    ("Odd, 1 stop bit", serial.PARITY_ODD, serial.STOPBITS_ONE),
    ("Even, 1 stop bit", serial.PARITY_EVEN, serial.STOPBITS_ONE),
    ("None, 1 stop bit", serial.PARITY_NONE, serial.STOPBITS_ONE),
    ("Odd, 2 stop bits", serial.PARITY_ODD, serial.STOPBITS_TWO),
    ("Even, 2 stop bits", serial.PARITY_EVEN, serial.STOPBITS_TWO),
]
PARITY_LABELS = [p[0] for p in PARITY_OPTIONS]
BAUD_RATES = [19200, 9600, 57600]

ABNORMAL = {32762: "RESERVED", 32764: "SKIP", 32765: "UNDER", 32766: "OVER", 32767: "OPEN"}

DEFAULT_CONFIG = {
    "port": "COM3",
    "baud": 19200,
    "parity": "Odd, 1 stop bit",
    "slave_id": 1,
    # Number of channels on your scanner model: 16 or 24
    "channel_count": 24,
    # Input type is set on the scanner itself (IN.CONF). Informational only, written to the log header.
    "input_type": "PT100 (RTD)",
    "interval_s": 5,
    "timeout_s": 0.5,
    # "float": use registers 32001.. (real values with decimals, recommended)
    # "integer": use registers 30001.. and divide by 10^decimals per channel
    "data_mode": "float",
    # "swapped" = low word first (Masibus "Swap Float"); "normal" = high word first.
    # "auto" = decided on connect by comparing against the integer registers.
    "float_word_order": "auto",
    "log_folder": "logs",
    "read_ambient": True,
    "channels": [
        {"name": f"CH{i:02d}", "unit": "°C", "decimals": 1, "enabled": True}
        for i in range(1, NUM_CH + 1)
    ],
    # ---- Sending data to another platform ----
    # If set, every reading is POSTed as JSON to this URL (empty = off).
    "http_post_url": "",
    "http_headers": {"Content-Type": "application/json"},
    # If > 0, the logger serves the latest reading at http://<this-pc>:<port>/api/latest
    "api_server_port": 0,
    "device_name": "Masibus-85XX-Scanner",
}


# --------------------------------------------------------------------------
# Config
# --------------------------------------------------------------------------
def load_config(path=CONFIG_PATH):
    cfg = json.loads(json.dumps(DEFAULT_CONFIG))
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            user = json.load(f)
        cfg.update({k: v for k, v in user.items() if k != "channels"})
        chans = user.get("channels") or []
        for i, ch in enumerate(chans[:NUM_CH]):
            cfg["channels"][i].update(ch)
    else:
        save_config(cfg, path)
    return cfg


def save_config(cfg, path=CONFIG_PATH):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2, ensure_ascii=False)


def channel_count(cfg):
    try:
        n = int(cfg.get("channel_count", NUM_CH))
    except (TypeError, ValueError):
        n = NUM_CH
    return max(1, min(NUM_CH, n))


def parity_tuple(label):
    for p in PARITY_OPTIONS:
        if p[0] == label:
            return p
    return PARITY_OPTIONS[1]


# --------------------------------------------------------------------------
# Modbus RTU (minimal, pyserial only)
# --------------------------------------------------------------------------
def crc16(data: bytes) -> int:
    crc = 0xFFFF
    for b in data:
        crc ^= b
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    return crc


class ModbusError(Exception):
    pass


class ModbusRTU:
    def __init__(self, port, baud, parity_label, timeout=0.5):
        _, parity, stopbits = parity_tuple(parity_label)
        self.ser = serial.Serial(port=port, baudrate=baud, bytesize=8, parity=parity,
                                 stopbits=stopbits, timeout=timeout)
        self.timeout = timeout
        self.lock = threading.Lock()

    def close(self):
        try:
            self.ser.close()
        except Exception:
            pass

    def read_registers(self, slave, address, count, fc=4):
        req = struct.pack(">BBHH", slave, fc, address, count)
        req += struct.pack("<H", crc16(req))
        expected = 5 + 2 * count
        with self.lock:
            self.ser.reset_input_buffer()
            self.ser.write(req)
            self.ser.flush()
            resp = b""
            deadline = time.monotonic() + self.timeout + expected * 11.0 / self.ser.baudrate
            while time.monotonic() < deadline:
                chunk = self.ser.read(max(1, expected - len(resp)))
                if chunk:
                    resp += chunk
                    if len(resp) >= 5 and resp[1] == (fc | 0x80):
                        resp = resp[:5]
                        break
                    if len(resp) >= expected:
                        break
            time.sleep(0.01)  # inter-frame gap
        if not resp:
            raise ModbusError("no reply (timeout)")
        if len(resp) < 5:
            raise ModbusError(f"short reply ({len(resp)} bytes)")
        body, crc = resp[:-2], struct.unpack("<H", resp[-2:])[0]
        if crc16(body) != crc:
            raise ModbusError("CRC error (check parity/baud, or noise on the line)")
        if resp[0] != slave:
            raise ModbusError(f"reply from wrong slave ID {resp[0]}")
        if resp[1] == (fc | 0x80):
            code = resp[2]
            names = {1: "illegal function", 2: "illegal data address", 3: "illegal data value"}
            raise ModbusError(f"exception {code}: {names.get(code, 'unknown')}")
        if resp[2] != 2 * count or len(resp) != expected:
            raise ModbusError("unexpected reply length")
        return list(struct.unpack(f">{count}H", resp[3:3 + 2 * count]))


# --------------------------------------------------------------------------
# Decoding
# --------------------------------------------------------------------------
def to_signed(v):
    return v - 0x10000 if v >= 0x8000 else v


def regs_to_float(r0, r1, order):
    word = (r1 << 16 | r0) if order == "swapped" else (r0 << 16 | r1)
    return struct.unpack(">f", struct.pack(">I", word))[0]


def guess_word_order(ints, float_regs):
    """Pick the float word order whose values agree with the integer registers."""
    score = {"swapped": 0, "normal": 0}
    for i, raw in enumerate(ints):
        if raw in ABNORMAL:
            continue
        iv = to_signed(raw)
        for order in score:
            f = regs_to_float(float_regs[2 * i], float_regs[2 * i + 1], order)
            if not math.isfinite(f) or abs(f) > 1e7:
                continue
            if any(abs(f * 10 ** k - iv) <= 1.01 for k in range(4)):
                score[order] += 1
    if score["normal"] > score["swapped"]:
        return "normal"
    return "swapped"


class Scanner:
    """Talks to one scanner and returns decoded readings."""

    def __init__(self, cfg):
        self.cfg = cfg
        self.bus = ModbusRTU(cfg["port"], int(cfg["baud"]), cfg["parity"], float(cfg["timeout_s"]))
        self.word_order = cfg.get("float_word_order", "auto")

    def close(self):
        self.bus.close()

    def read(self):
        cfg = self.cfg
        sid = int(cfg["slave_id"])
        n = channel_count(cfg)
        ints = self.bus.read_registers(sid, 0, n, fc=4)
        ambient = None
        if cfg.get("read_ambient", True):
            try:
                amb = self.bus.read_registers(sid, 24, 1, fc=4)[0]  # 30025
                if amb not in ABNORMAL:
                    ambient = to_signed(amb) / 10.0
            except ModbusError as e:
                if "exception" in str(e):
                    cfg["read_ambient"] = False
                else:
                    raise
        floats = None
        if cfg["data_mode"] == "float":
            try:
                floats = self.bus.read_registers(sid, 2000, 2 * n, fc=4)
            except ModbusError as e:
                if "exception" in str(e):  # model without float registers
                    cfg["data_mode"] = "integer"
                else:
                    raise
        if floats and self.word_order == "auto":
            self.word_order = guess_word_order(ints, floats)

        channels = []
        for i in range(n):
            ch_cfg = cfg["channels"][i]
            raw = ints[i]
            status = ABNORMAL.get(raw, "OK")
            value = None
            if status == "OK":
                if floats:
                    value = regs_to_float(floats[2 * i], floats[2 * i + 1], self.word_order)
                    if not math.isfinite(value):
                        value, status = None, "BAD"
                else:
                    value = to_signed(raw) / (10 ** int(ch_cfg.get("decimals", 0)))
                if value is not None:
                    value = round(value, int(ch_cfg.get("decimals", 1)))
            channels.append({
                "ch": i + 1, "name": ch_cfg["name"], "unit": ch_cfg.get("unit", ""),
                "value": value, "status": status, "raw": raw,
                "enabled": ch_cfg.get("enabled", True),
            })
        return {"time": datetime.now(), "channels": channels, "ambient": ambient}


# --------------------------------------------------------------------------
# Auto-detect
# --------------------------------------------------------------------------
def auto_detect(port, slave_ids=range(1, 11), log=print, stop_event=None):
    """Try baud/parity/slave combinations; return dict of working settings or None."""
    combos = []
    for baud in BAUD_RATES:
        for label in [PARITY_LABELS[1]] + [p for p in PARITY_LABELS if p != PARITY_LABELS[1]]:
            combos.append((baud, label))
    slave_ids = list(slave_ids)
    first = [1] if 1 in slave_ids else slave_ids[:1]
    rest = [s for s in slave_ids if s not in first]
    for ids in (first, rest):
        for baud, label in combos:
            if stop_event and stop_event.is_set():
                return None
            try:
                bus = ModbusRTU(port, baud, label, timeout=0.25)
            except Exception as e:
                log(f"Cannot open {port}: {e}")
                return None
            try:
                for sid in ids:
                    if stop_event and stop_event.is_set():
                        return None
                    log(f"Trying {baud} baud, {label}, slave {sid} ...")
                    try:
                        regs = bus.read_registers(sid, 0, 1, fc=4)
                        log(f"FOUND: {baud} baud, parity {label}, slave ID {sid} (CH1 raw={regs[0]})")
                        return {"baud": baud, "parity": label, "slave_id": sid}
                    except ModbusError as e:
                        if "exception" in str(e) or "wrong slave" in str(e):
                            log(f"FOUND (device answered with {e}): {baud}, {label}, slave {sid}")
                            return {"baud": baud, "parity": label, "slave_id": sid}
            finally:
                bus.close()
    log("No reply. Check wiring (swap A/B), the COM port, and the scanner's CM.CONF settings.")
    return None


# --------------------------------------------------------------------------
# Outputs: CSV, HTTP POST, local JSON API
# --------------------------------------------------------------------------
class CsvLogger:
    def __init__(self, cfg):
        self.cfg = cfg
        folder = cfg.get("log_folder", "logs")
        self.folder = folder if os.path.isabs(folder) else os.path.join(APP_DIR, folder)
        os.makedirs(self.folder, exist_ok=True)
        self.current_path = None

    def path_for(self, t):
        return os.path.join(self.folder, f"scanner_{t:%Y-%m-%d}.csv")

    def write(self, reading):
        t = reading["time"]
        path = self.path_for(t)
        new = not os.path.exists(path)
        chans = [c for c in reading["channels"] if c["enabled"]]
        with open(path, "a", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f)
            if new:
                hdr = ["Date", "Time"] + [f"{c['name']} ({c['unit']})" if c["unit"] else c["name"]
                                          for c in chans]
                if self.cfg.get("read_ambient", True):
                    hdr.append("Ambient")
                w.writerow(hdr)
            row = [t.strftime("%Y-%m-%d"), t.strftime("%H:%M:%S")]
            row += [c["value"] if c["status"] == "OK" else c["status"] for c in chans]
            if self.cfg.get("read_ambient", True):
                row.append(reading["ambient"] if reading["ambient"] is not None else "")
            w.writerow(row)
        self.current_path = path


def reading_to_json(reading, cfg):
    return {
        "device": cfg.get("device_name", "scanner"),
        "timestamp": reading["time"].isoformat(timespec="seconds"),
        "ambient": reading["ambient"],
        "channels": [
            {"ch": c["ch"], "name": c["name"], "unit": c["unit"],
             "value": c["value"], "status": c["status"]}
            for c in reading["channels"] if c["enabled"]
        ],
    }


class HttpForwarder(threading.Thread):
    """Posts readings to a URL in the background so slow networks never block logging."""

    def __init__(self, cfg, log):
        super().__init__(daemon=True)
        self.cfg, self.log = cfg, log
        self.q = queue.Queue(maxsize=1000)
        self.last_error = None

    def submit(self, payload):
        try:
            self.q.put_nowait(payload)
        except queue.Full:
            pass

    def run(self):
        while True:
            payload = self.q.get()
            url = self.cfg.get("http_post_url")
            if not url:
                continue
            try:
                req = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                             headers=self.cfg.get("http_headers") or {},
                                             method="POST")
                urllib.request.urlopen(req, timeout=10).read()
                if self.last_error:
                    self.log("HTTP upload working again")
                self.last_error = None
            except Exception as e:
                if str(e) != self.last_error:
                    self.log(f"HTTP upload failed: {e}")
                self.last_error = str(e)


LATEST = {"data": None}


class _ApiHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/api/latest"):
            body = json.dumps(LATEST["data"] or {}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, *a):
        pass


def start_api_server(port, log):
    try:
        srv = ThreadingHTTPServer(("0.0.0.0", port), _ApiHandler)
    except OSError as e:
        log(f"Could not start API server on port {port}: {e}")
        return None
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    log(f"Latest reading available at http://localhost:{port}/api/latest")
    return srv


def export_xlsx(csv_paths, out_path):
    """Combine one or more daily CSV logs into a formatted Excel workbook.
    Sheet 'Data' has all rows (numbers stay numbers, fault codes stay text).
    Returns the number of data rows written."""
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    ws.title = "Data"
    header = None
    rows = 0
    red = Font(color="C62828", bold=True)
    for path in sorted(csv_paths):
        with open(path, newline="", encoding="utf-8-sig") as f:
            rd = csv.reader(f)
            hdr = next(rd, None)
            if not hdr:
                continue
            if header is None:
                header = ["Timestamp"] + hdr[2:]
                ws.append(header)
            elif ["Timestamp"] + hdr[2:] != header:
                ws.append([])
                ws.append(["Timestamp"] + hdr[2:])  # channel names changed in this file
            for r in rd:
                if len(r) < 2:
                    continue
                try:
                    ts = datetime.strptime(f"{r[0]} {r[1]}", "%Y-%m-%d %H:%M:%S")
                except ValueError:
                    ts = f"{r[0]} {r[1]}"
                out = [ts]
                for v in r[2:]:
                    try:
                        out.append(float(v))
                    except ValueError:
                        out.append(v)
                ws.append(out)
                rows += 1
                for cell in ws[ws.max_row][1:]:
                    if isinstance(cell.value, str) and cell.value:
                        cell.font = red
    if header is None:
        raise ValueError("no data in the selected files")
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="305496")
        cell.alignment = Alignment(horizontal="center", wrap_text=True)
    for row in ws.iter_rows(min_row=2, max_col=1):
        if isinstance(row[0].value, datetime):
            row[0].number_format = "yyyy-mm-dd hh:mm:ss"
    ws.column_dimensions["A"].width = 20
    for c in range(2, len(header) + 1):
        ws.column_dimensions[get_column_letter(c)].width = 12
    ws.freeze_panes = "B2"
    ws.auto_filter.ref = ws.dimensions
    wb.save(out_path)
    return rows


# --------------------------------------------------------------------------
# Polling worker
# --------------------------------------------------------------------------
class Poller(threading.Thread):
    def __init__(self, cfg, on_reading, on_error, log):
        super().__init__(daemon=True)
        self.cfg, self.on_reading, self.on_error, self.log = cfg, on_reading, on_error, log
        self.stop_event = threading.Event()
        self.logging_enabled = True
        self.csv = CsvLogger(cfg)
        self.http = HttpForwarder(cfg, log)
        self.http.start()

    def stop(self):
        self.stop_event.set()

    def run(self):
        scanner = None
        fails = 0
        while not self.stop_event.is_set():
            t0 = time.monotonic()
            try:
                if scanner is None:
                    scanner = Scanner(self.cfg)
                    self.log(f"Connected to {self.cfg['port']} @ {self.cfg['baud']}, "
                             f"{self.cfg['parity']}, slave {self.cfg['slave_id']}")
                reading = None
                for attempt in range(3):
                    try:
                        reading = scanner.read()
                        break
                    except ModbusError:
                        if attempt == 2:
                            raise
                if fails:
                    self.log("Communication restored")
                fails = 0
                payload = reading_to_json(reading, self.cfg)
                LATEST["data"] = payload
                if self.logging_enabled:
                    self.csv.write(reading)
                if self.cfg.get("http_post_url"):
                    self.http.submit(payload)
                self.on_reading(reading)
            except Exception as e:  # keep running whatever happens; retry next interval
                fails += 1
                self.on_error(str(e) or e.__class__.__name__)
                if not isinstance(e, ModbusError) and scanner:
                    scanner.close()
                    scanner = None
            interval = max(0.5, float(self.cfg.get("interval_s", 5)))
            self.stop_event.wait(max(0.0, interval - (time.monotonic() - t0)))
        if scanner:
            scanner.close()


# --------------------------------------------------------------------------
# Console mode
# --------------------------------------------------------------------------
def run_console(cfg):
    print(f"Logging to folder: {CsvLogger(cfg).folder}   (Ctrl+C to stop)")
    if int(cfg.get("api_server_port") or 0) > 0:
        start_api_server(int(cfg["api_server_port"]), print)

    def show(r):
        parts = []
        for c in r["channels"]:
            if c["enabled"]:
                v = c["value"] if c["status"] == "OK" else c["status"]
                parts.append(f"{c['name']}={v}")
        print(f"{r['time']:%H:%M:%S}  " + "  ".join(parts))

    p = Poller(cfg, show, lambda e: print(f"{datetime.now():%H:%M:%S}  ERROR: {e}"), print)
    p.start()
    try:
        while p.is_alive():
            time.sleep(0.5)
    except KeyboardInterrupt:
        p.stop()
        p.join(3)


# --------------------------------------------------------------------------
# GUI (tkinter, included with Python on Windows)
# --------------------------------------------------------------------------
def run_gui(cfg):
    import tkinter as tk
    from tkinter import ttk, messagebox

    root = tk.Tk()
    root.title("Masibus 16/24-Channel Scanner Logger")
    root.geometry("1180x720")
    events = queue.Queue()
    state = {"poller": None, "detect_stop": None}

    # ---- settings bar ----
    bar = ttk.Frame(root, padding=6)
    bar.pack(fill="x")

    def ports():
        return [p.device for p in serial.tools.list_ports.comports()] or [cfg["port"]]

    v_port = tk.StringVar(value=cfg["port"])
    v_baud = tk.StringVar(value=str(cfg["baud"]))
    v_par = tk.StringVar(value=cfg["parity"])
    v_sid = tk.StringVar(value=str(cfg["slave_id"]))
    v_int = tk.StringVar(value=str(cfg["interval_s"]))
    v_mode = tk.StringVar(value=cfg["data_mode"])
    v_nch = tk.StringVar(value=str(channel_count(cfg)))
    v_log = tk.BooleanVar(value=True)

    def lbl(t):
        ttk.Label(bar, text=t).pack(side="left", padx=(8, 2))

    lbl("Port")
    cb_port = ttk.Combobox(bar, textvariable=v_port, values=ports(), width=8)
    cb_port.pack(side="left")
    ttk.Button(bar, text="↻", width=2,
               command=lambda: cb_port.configure(values=ports())).pack(side="left")
    lbl("Baud")
    ttk.Combobox(bar, textvariable=v_baud, values=[str(b) for b in BAUD_RATES],
                 width=7).pack(side="left")
    lbl("Parity")
    ttk.Combobox(bar, textvariable=v_par, values=PARITY_LABELS, width=16,
                 state="readonly").pack(side="left")
    lbl("Slave ID")
    ttk.Spinbox(bar, textvariable=v_sid, from_=1, to=247, width=4).pack(side="left")
    lbl("Interval (s)")
    ttk.Spinbox(bar, textvariable=v_int, from_=1, to=3600, width=5).pack(side="left")
    lbl("Channels")
    cb_nch = ttk.Combobox(bar, textvariable=v_nch, values=[str(c) for c in CHANNEL_COUNTS],
                          width=3, state="readonly")
    cb_nch.pack(side="left")
    lbl("Data")
    ttk.Combobox(bar, textvariable=v_mode, values=["float", "integer"], width=7,
                 state="readonly").pack(side="left")
    ttk.Checkbutton(bar, text="Save CSV", variable=v_log).pack(side="left", padx=8)

    btns = ttk.Frame(root, padding=(6, 0))
    btns.pack(fill="x")
    b_start = ttk.Button(btns, text="▶ Start")
    b_stop = ttk.Button(btns, text="■ Stop", state="disabled")
    b_detect = ttk.Button(btns, text="Auto-detect settings")
    b_folder = ttk.Button(btns, text="Open log folder")
    b_xlsx = ttk.Button(btns, text="Download Excel (.xlsx)")
    for b in (b_start, b_stop, b_detect, b_folder, b_xlsx):
        b.pack(side="left", padx=3, pady=4)
    v_status = tk.StringVar(value="Stopped")
    ttk.Label(btns, textvariable=v_status, foreground="#555").pack(side="left", padx=12)

    # ---- channel tiles ----
    grid = tk.Frame(root, bg="#1e1e1e")
    grid.pack(fill="both", expand=True, padx=6, pady=6)
    tiles = []

    def build_tiles():
        for f, *_ in tiles:
            f.destroy()
        tiles.clear()
        n = channel_count(cfg)
        cols = 6 if n > 16 else 4
        rows = (n + cols - 1) // cols
        for i in range(n):
            r, c = divmod(i, cols)
            f = tk.Frame(grid, bg="#2b2b2b", highlightthickness=2, highlightbackground="#444")
            f.grid(row=r, column=c, sticky="nsew", padx=3, pady=3)
            name = tk.Label(f, text=f"{i + 1}. {cfg['channels'][i]['name']}", fg="#bbb",
                            bg="#2b2b2b", font=("Segoe UI", 10))
            name.pack(anchor="w", padx=6, pady=(4, 0))
            val = tk.Label(f, text="--", fg="#eee", bg="#2b2b2b", font=("Segoe UI", 24, "bold"))
            val.pack(expand=True)
            unit = tk.Label(f, text=cfg["channels"][i].get("unit", ""), fg="#888", bg="#2b2b2b",
                            font=("Segoe UI", 9))
            unit.pack(anchor="e", padx=6, pady=(0, 4))
            tiles.append((f, name, val, unit))
        for c in range(6):
            grid.columnconfigure(c, weight=1 if c < cols else 0)
        for r in range(6):
            grid.rowconfigure(r, weight=1 if r < rows else 0)

    build_tiles()

    bottom = ttk.Frame(root, padding=(6, 0, 6, 6))
    bottom.pack(fill="x")
    v_amb = tk.StringVar(value="Ambient: --")
    v_file = tk.StringVar(value="")
    ttk.Label(bottom, textvariable=v_amb).pack(side="left")
    ttk.Label(bottom, textvariable=v_file, foreground="#555").pack(side="right")
    logbox = tk.Text(root, height=6, bg="#111", fg="#9c9", font=("Consolas", 9))
    logbox.pack(fill="x", padx=6, pady=(0, 6))

    def log(msg):
        events.put(("log", f"{datetime.now():%H:%M:%S}  {msg}"))

    def apply_settings():
        try:
            cfg.update(port=v_port.get().strip(), baud=int(v_baud.get()), parity=v_par.get(),
                       slave_id=int(v_sid.get()), interval_s=float(v_int.get()),
                       data_mode=v_mode.get(), channel_count=int(v_nch.get()))
        except ValueError:
            messagebox.showerror("Settings", "Baud, slave ID and interval must be numbers.")
            return False
        save_config(cfg)
        return True

    def start():
        if not apply_settings():
            return
        p = Poller(cfg, lambda r: events.put(("reading", r)),
                   lambda e: events.put(("error", e)), log)
        p.logging_enabled = v_log.get()
        state["poller"] = p
        p.start()
        b_start.configure(state="disabled")
        b_detect.configure(state="disabled")
        b_stop.configure(state="normal")
        v_status.set("Running...")

    def stop():
        if state["poller"]:
            state["poller"].stop()
            state["poller"] = None
        b_start.configure(state="normal")
        b_detect.configure(state="normal")
        b_stop.configure(state="disabled")
        v_status.set("Stopped")

    def detect():
        port = v_port.get().strip()
        b_detect.configure(state="disabled")
        b_start.configure(state="disabled")
        v_status.set("Auto-detecting... (can take ~1 min)")

        def work():
            res = auto_detect(port, log=log)
            events.put(("detected", res))
        threading.Thread(target=work, daemon=True).start()

    def open_folder():
        folder = CsvLogger(cfg).folder
        if sys.platform.startswith("win"):
            os.startfile(folder)
        else:
            messagebox.showinfo("Log folder", folder)

    b_start.configure(command=start)
    b_stop.configure(command=stop)
    b_detect.configure(command=detect)
    b_folder.configure(command=open_folder)

    def on_nch(*_):
        if state["poller"]:
            messagebox.showinfo("Channels", "Stop logging before changing the channel count.")
            v_nch.set(str(channel_count(cfg)))
            return
        cfg["channel_count"] = int(v_nch.get())
        save_config(cfg)
        build_tiles()
    cb_nch.bind("<<ComboboxSelected>>", on_nch)

    def download_xlsx():
        from tkinter import filedialog
        folder = CsvLogger(cfg).folder
        files = filedialog.askopenfilenames(
            title="Select one or more daily CSV logs (Ctrl+click for several)",
            initialdir=folder, filetypes=[("CSV logs", "*.csv")])
        if not files:
            return
        files = sorted(files)
        first = os.path.splitext(os.path.basename(files[0]))[0]
        last = os.path.splitext(os.path.basename(files[-1]))[0]
        name = first if first == last else f"{first}_to_{last.replace('scanner_', '')}"
        out = filedialog.asksaveasfilename(title="Save Excel file as", initialdir=folder,
                                           initialfile=name + ".xlsx",
                                           defaultextension=".xlsx",
                                           filetypes=[("Excel workbook", "*.xlsx")])
        if not out:
            return
        try:
            rows = export_xlsx(files, out)
        except ImportError:
            messagebox.showerror("Excel", "openpyxl is missing. Run:  pip install openpyxl")
            return
        except Exception as e:
            messagebox.showerror("Excel", f"Export failed: {e}")
            return
        log(f"Excel saved: {out} ({rows} rows)")
        if messagebox.askyesno("Excel", f"Saved {rows} rows to\n{out}\n\nOpen it now?") \
                and sys.platform.startswith("win"):
            os.startfile(out)
    b_xlsx.configure(command=download_xlsx)
    v_log.trace_add("write", lambda *a: state["poller"] and
                    setattr(state["poller"], "logging_enabled", v_log.get()))

    def pump():
        while True:
            try:
                kind, data = events.get_nowait()
            except queue.Empty:
                break
            if kind == "log":
                logbox.insert("end", data + "\n")
                logbox.see("end")
            elif kind == "reading":
                for c, (f, name, val, unit) in zip(data["channels"], tiles):
                    if not c["enabled"]:
                        val.configure(text="off", fg="#555")
                        f.configure(highlightbackground="#333")
                    elif c["status"] == "OK":
                        val.configure(text=f"{c['value']}", fg="#eee")
                        f.configure(highlightbackground="#2e7d32")
                    else:
                        val.configure(text=c["status"], fg="#ff6b6b")
                        f.configure(highlightbackground="#c62828")
                if data["ambient"] is not None:
                    v_amb.set(f"Ambient: {data['ambient']}")
                v_status.set(f"Last reading {data['time']:%H:%M:%S}")
                p = state["poller"]
                if p and p.csv.current_path and p.logging_enabled:
                    v_file.set(f"Logging to {p.csv.current_path}")
            elif kind == "error":
                v_status.set(f"Comm error: {data}")
                for f, *_ in tiles:
                    f.configure(highlightbackground="#777")
                log(f"ERROR: {data}")
            elif kind == "detected":
                b_detect.configure(state="normal")
                b_start.configure(state="normal")
                if data:
                    v_baud.set(str(data["baud"]))
                    v_par.set(data["parity"])
                    v_sid.set(str(data["slave_id"]))
                    apply_settings()
                    v_status.set("Scanner found. Settings saved. Press Start.")
                else:
                    v_status.set("Scanner not found. See log below.")
        root.after(200, pump)

    if int(cfg.get("api_server_port") or 0) > 0:
        start_api_server(int(cfg["api_server_port"]), log)
    log(f"Config file: {CONFIG_PATH}  (edit channel names/units/decimals there)")
    pump()

    def on_close():
        stop()
        root.destroy()
    root.protocol("WM_DELETE_WINDOW", on_close)
    root.mainloop()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--nogui", action="store_true", help="console mode")
    ap.add_argument("--detect", action="store_true", help="only auto-detect comm settings")
    ap.add_argument("--port", help="override COM port, e.g. COM3")
    ap.add_argument("--config", help="path to config json")
    ap.add_argument("--channels", type=int, choices=CHANNEL_COUNTS, help="16 or 24 channel model")
    ap.add_argument("--export-xlsx", nargs="+", metavar="CSV",
                    help="convert CSV log(s) to Excel, e.g. --export-xlsx logs\\scanner_2026-12-10.csv")
    ap.add_argument("-o", "--output", help="output .xlsx path for --export-xlsx")
    args = ap.parse_args()

    global CONFIG_PATH
    if args.config:
        CONFIG_PATH = os.path.abspath(args.config)
    cfg = load_config(CONFIG_PATH)
    if args.port:
        cfg["port"] = args.port
    if args.channels:
        cfg["channel_count"] = args.channels
        save_config(cfg, CONFIG_PATH)

    if args.export_xlsx:
        out = args.output or os.path.splitext(sorted(args.export_xlsx)[0])[0] + ".xlsx"
        n = export_xlsx(args.export_xlsx, out)
        print(f"Saved {n} rows to {out}")
        return

    if args.detect:
        res = auto_detect(cfg["port"])
        if res:
            cfg.update(res)
            save_config(cfg, CONFIG_PATH)
            print(f"Saved to {CONFIG_PATH}")
        return
    if args.nogui:
        run_console(cfg)
    else:
        run_gui(cfg)


if __name__ == "__main__":
    main()
