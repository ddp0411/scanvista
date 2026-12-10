"""Tests for the outbox, uploader, config sync and CSV backfill.
Run from the logger folder:  python -m unittest discover -s tests -v
Standard library only; pyserial is stubbed if it is not installed."""
import gzip
import json
import os
import sys
import tempfile
import threading
import time
import types
import unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

try:
    import serial  # noqa: F401
except ImportError:  # stub just enough of pyserial for the module to import
    serial = types.ModuleType("serial")
    serial.PARITY_NONE, serial.PARITY_ODD, serial.PARITY_EVEN = "N", "O", "E"
    serial.STOPBITS_ONE, serial.STOPBITS_TWO = 1, 2
    serial.Serial = object
    tools = types.ModuleType("serial.tools")
    list_ports = types.ModuleType("serial.tools.list_ports")
    list_ports.comports = lambda: []
    tools.list_ports = list_ports
    serial.tools = tools
    sys.modules.update({"serial": serial, "serial.tools": tools, "serial.tools.list_ports": list_ports})

import masibus_logger as ml  # noqa: E402

IST = timezone(timedelta(hours=5, minutes=30))


def make_cfg(**kw):
    cfg = json.loads(json.dumps(ml.DEFAULT_CONFIG))
    cfg.update(kw)
    return cfg


def make_reading(t, n=24, fault_ch=None, disabled_ch=None):
    chans = []
    for i in range(1, n + 1):
        st = "OPEN" if i == fault_ch else "OK"
        chans.append({"ch": i, "name": f"CH{i:02d}", "unit": "°C", "value": None if st != "OK" else 20.0 + i,
                      "status": st, "raw": 0, "enabled": i != disabled_ch})
    return {"time": t, "channels": chans, "ambient": 30.5}


class FakeServer:
    """Tiny HTTP server that records ingest requests and answers with a scripted status."""

    def __init__(self):
        self.requests = []
        self.codes = []  # status codes to return, in order; default 200
        self.config = {"device_name": "Dev", "site_name": "Site", "timezone": "Asia/Kolkata",
                       "channel_count": 24, "interval_s": 5, "channels": []}
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                raw = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                if self.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                outer.requests.append({"auth": self.headers.get("Authorization"), "body": json.loads(raw)})
                code = outer.codes.pop(0) if outer.codes else 200
                body = json.dumps({"accepted": 1}).encode()
                self.send_response(code)
                if code == 429:
                    self.send_header("Retry-After", "7")
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                code = outer.codes.pop(0) if outer.codes else 200
                body = json.dumps(outer.config).encode()
                self.send_response(code)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class TempDirCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name
        self.logs = []

    def tearDown(self):
        self.tmp.cleanup()

    def log(self, msg):
        self.logs.append(msg)


class TestReadingFormat(unittest.TestCase):
    def test_v1_reading_has_offset_and_nulls(self):
        r = ml.reading_to_v1(make_reading(datetime(2026, 12, 10, 10, 15, 5, tzinfo=IST), fault_ch=7, disabled_ch=3))
        self.assertEqual(r["ts"], "2026-12-10T10:15:05+05:30")
        self.assertEqual(len(r["channels"]), 24)
        by = {c["ch"]: c for c in r["channels"]}
        self.assertEqual(by[1], {"ch": 1, "value": 21.0, "status": "OK"})
        self.assertEqual(by[3], {"ch": 3, "value": None, "status": "DISABLED"})
        self.assertEqual(by[7], {"ch": 7, "value": None, "status": "OPEN"})
        self.assertEqual(r["ambient"], 30.5)

    def test_reserved_and_nan_become_bad(self):
        rd = make_reading(datetime(2026, 12, 10, 10, 0, tzinfo=IST))
        rd["channels"][0]["status"] = "RESERVED"
        rd["channels"][1]["value"] = float("nan")
        rd["ambient"] = float("inf")
        r = ml.reading_to_v1(rd)
        self.assertEqual(r["channels"][0]["status"], "BAD")
        self.assertEqual(r["channels"][1], {"ch": 2, "value": None, "status": "BAD"})
        self.assertIsNone(r["ambient"])

    def test_naive_time_gets_local_offset(self):
        self.assertRegex(ml.iso_offset(datetime(2026, 12, 10, 10, 0)), r"[+-]\d\d:\d\d$")
        self.assertRegex(ml.iso_offset(ml.now_local()), r"[+-]\d\d:\d\d$")

    def test_platform_url_normalised(self):
        cfg = make_cfg(platform_url="http://x:3000/api/v1/ingest/", platform_api_key="k",
                       extra_platforms=[{"url": "https://cloud/", "api_key": "k2"}, {"url": "no-key"}])
        t = ml.platform_targets(cfg)
        self.assertEqual([x["url"] for x in t], ["http://x:3000", "https://cloud"])
        self.assertEqual(ml.platform_targets(make_cfg(platform_url="http://x", platform_api_key="k",
                                                      upload_enabled=False)), [])


class TestOutbox(TempDirCase):
    def payload(self, minute):
        return ml.reading_to_v1(make_reading(datetime(2026, 12, 10, 10, minute, tzinfo=IST)))

    def test_add_peek_delete_in_time_order(self):
        ob = ml.Outbox(os.path.join(self.dir, "o.sqlite3"))
        for m in (5, 1, 3):
            ob.add(self.payload(m), ["main"])
        rows = ob.peek("main", 2)
        self.assertEqual([ts for ts, _ in rows], ["2026-12-10T10:01:00+05:30", "2026-12-10T10:03:00+05:30"])
        ob.delete("main", [ts for ts, _ in rows])
        self.assertEqual(ob.count("main"), 1)
        ob.close()

    def test_duplicates_ignored_and_targets_separate(self):
        ob = ml.Outbox(os.path.join(self.dir, "o.sqlite3"))
        self.assertEqual(ob.add(self.payload(1), ["main", "extra1"]), 2)
        self.assertEqual(ob.add(self.payload(1), ["main", "extra1"]), 0)
        self.assertEqual(ob.counts(), {"main": 1, "extra1": 1})
        ob.close()

    def test_survives_reopen(self):
        path = os.path.join(self.dir, "o.sqlite3")
        ob = ml.Outbox(path)
        ob.add_many([self.payload(m) for m in range(10)], ["main"])
        ob.close()
        ob2 = ml.Outbox(path)
        self.assertEqual(ob2.count("main"), 10)
        self.assertEqual(json.loads(ob2.peek("main", 1)[0][1])["ts"], "2026-12-10T10:00:00+05:30")
        ob2.close()

    def test_trim_drops_old(self):
        ob = ml.Outbox(os.path.join(self.dir, "o.sqlite3"))
        old = ml.reading_to_v1(make_reading(ml.now_local() - timedelta(days=40)))
        new = ml.reading_to_v1(make_reading(ml.now_local()))
        ob.add_many([old, new], ["main"])
        self.assertEqual(ob.trim(30), 1)
        self.assertEqual(ob.count(), 1)
        ob.close()


class TestUploader(TempDirCase):
    def setUp(self):
        super().setUp()
        self.srv = FakeServer()
        self.cfg = make_cfg(platform_url=self.srv.url, platform_api_key="sv_live_test", upload_batch_size=3)
        self.ob = ml.Outbox(os.path.join(self.dir, "o.sqlite3"))
        self.up = ml.Uploader(self.cfg, ml.platform_targets(self.cfg)[0], self.ob, self.log)
        start = datetime(2026, 12, 10, 10, 0, tzinfo=IST)
        self.ob.add_many([ml.reading_to_v1(make_reading(start + timedelta(seconds=5 * i))) for i in range(7)], ["main"])

    def tearDown(self):
        self.ob.close()
        self.srv.close()
        super().tearDown()

    def test_uploads_batches_gzip_with_key(self):
        results = [self.up.upload_once()[0] for _ in range(4)]
        self.assertEqual(results, ["sent", "sent", "sent", "empty"])
        self.assertEqual(self.ob.count(), 0)
        self.assertEqual([len(r["body"]["readings"]) for r in self.srv.requests], [3, 3, 1])
        first = self.srv.requests[0]
        self.assertEqual(first["auth"], "Bearer sv_live_test")
        self.assertEqual(first["body"]["schema"], 1)
        self.assertEqual(first["body"]["logger"]["version"], ml.LOGGER_VERSION)
        self.assertEqual(first["body"]["readings"][0]["ts"], "2026-12-10T10:00:00+05:30")
        self.assertIn("uploaded", self.up.status_text(0))

    def test_server_error_keeps_rows_and_backs_off(self):
        self.srv.codes = [500, 503, 500]
        waits = [self.up.upload_once() for _ in range(3)]
        self.assertEqual([w[0] for w in waits], ["retry"] * 3)
        self.assertEqual([w[1] for w in waits], [2.0, 4.0, 8.0])
        self.assertEqual(self.ob.count(), 7)
        self.assertEqual(self.up.upload_once()[0], "sent")
        self.assertEqual(self.up.backoff, 0.0)

    def test_backoff_caps_at_five_minutes(self):
        self.up.backoff = 250
        self.srv.codes = [500, 500]
        self.assertEqual(self.up.upload_once()[1], 300.0)
        self.assertEqual(self.up.upload_once()[1], 300.0)

    def test_offline_keeps_rows(self):
        self.srv.close()
        self.up.target = dict(self.up.target, url="http://127.0.0.1:9")  # nothing listens here
        result, wait = self.up.upload_once()
        self.assertEqual((result, wait), ("retry", 2.0))
        self.assertEqual(self.ob.count(), 7)
        self.assertTrue(self.up.status_text(7).startswith("offline, 7 queued"))
        self.srv = FakeServer()  # for tearDown

    def test_400_moves_batch_to_rejected(self):
        self.srv.codes = [400]
        self.assertEqual(self.up.upload_once()[0], "sent")
        self.assertEqual(self.ob.count(), 4)
        files = os.listdir(os.path.join(self.dir, "rejected"))
        self.assertEqual(len(files), 1)
        with open(os.path.join(self.dir, "rejected", files[0]), encoding="utf-8") as f:
            self.assertEqual(len(json.load(f)["readings"]), 3)

    def test_401_stops(self):
        self.srv.codes = [401]
        self.assertEqual(self.up.upload_once()[0], "stopped")
        self.assertEqual(self.up.upload_once()[0], "stopped")
        self.assertEqual(len(self.srv.requests), 1)
        self.assertEqual(self.ob.count(), 7)
        self.assertEqual(self.up.status_text(7), "API key rejected")

    def test_413_halves_batch(self):
        self.srv.codes = [413]
        self.assertEqual(self.up.upload_once(), ("retry", 0))
        self.assertEqual(self.up.batch, 1)
        self.assertEqual(self.up.upload_once()[0], "sent")
        self.assertEqual(len(self.srv.requests[-1]["body"]["readings"]), 1)

    def test_429_waits_retry_after(self):
        self.srv.codes = [429]
        self.assertEqual(self.up.upload_once(), ("retry", 7.0))
        self.assertEqual(self.ob.count(), 7)

    def test_thread_drains_queue(self):
        self.up.start()
        deadline = time.time() + 10
        while self.ob.count() and time.time() < deadline:
            time.sleep(0.05)
        self.up.stop()
        self.assertEqual(self.ob.count(), 0)


class TestConfigSync(TempDirCase):
    def test_apply_remote_config(self):
        cfg = make_cfg()
        changes = ml.apply_remote_config(cfg, {"channels": [
            {"ch": 5, "name": "Furnace Top", "unit": "°C", "decimals": 2, "enabled": False},
            {"ch": 6, "name": "CH06", "unit": "°C", "decimals": 1, "enabled": True},  # unchanged
            {"ch": 99, "name": "bad"}, {"ch": 7, "name": 123, "decimals": True},
        ]})
        self.assertEqual(len(changes), 3)
        self.assertEqual(cfg["channels"][4], {"name": "Furnace Top", "unit": "°C", "decimals": 2, "enabled": False})
        self.assertEqual(cfg["channels"][6]["name"], "CH07")

    def test_sync_saves_config_and_calls_back(self):
        srv = FakeServer()
        srv.config["channels"] = [{"ch": 1, "name": "Zone A", "unit": "°C", "decimals": 1, "enabled": True}]
        old_path = ml.CONFIG_PATH
        ml.CONFIG_PATH = os.path.join(self.dir, "logger_config.json")
        try:
            cfg = make_cfg(platform_url=srv.url, platform_api_key="k", outbox_path=os.path.join(self.dir, "o.sqlite3"))
            called = []
            sync = ml.PlatformSync(cfg, self.log, on_config_change=lambda: called.append(1))
            self.assertEqual(len(sync.sync_config()), 1)
            self.assertEqual(called, [1])
            with open(ml.CONFIG_PATH, encoding="utf-8") as f:
                self.assertEqual(json.load(f)["channels"][0]["name"], "Zone A")
            self.assertEqual(sync.sync_config(), [])  # nothing new
            srv.codes = [401]
            self.assertIsNone(sync.sync_config())  # errors are quiet
            sync.outbox.close()
        finally:
            ml.CONFIG_PATH = old_path
            srv.close()


class TestCsvBackfill(TempDirCase):
    def write_csv(self, header, rows):
        path = os.path.join(self.dir, "scanner_2026-10-01.csv")
        with open(path, "w", newline="", encoding="utf-8-sig") as f:
            import csv
            w = csv.writer(f)
            w.writerow(header)
            w.writerows(rows)
        return path

    def test_parse_by_name(self):
        cfg = make_cfg()
        cfg["channels"][4]["name"] = "Furnace Top"
        path = self.write_csv(["Date", "Time", "CH01 (°C)", "Furnace Top (°C)", "Ambient"],
                              [["2026-10-01", "10:00:00", "21.5", "OPEN", "30.1"],
                               ["2026-10-01", "10:00:05", "RESERVED", "", ""],
                               ["", "", "", "", ""]])
        out = list(ml.parse_logger_csv(path, cfg))
        self.assertEqual(len(out), 2)
        self.assertEqual(out[0]["channels"], [{"ch": 1, "value": 21.5, "status": "OK"},
                                              {"ch": 5, "value": None, "status": "OPEN"}])
        self.assertEqual(out[0]["ambient"], 30.1)
        self.assertRegex(out[0]["ts"], r"^2026-10-01T10:00:00[+-]\d\d:\d\d$")
        self.assertEqual([c["status"] for c in out[1]["channels"]], ["BAD", "BAD"])
        self.assertIsNone(out[1]["ambient"])

    def test_positional_and_explicit_mapping(self):
        cfg = make_cfg(channel_count=16)
        header = ["Date", "Time"] + [f"Zone {i}" for i in range(16)]
        self.assertEqual(ml.map_csv_columns(header[2:], cfg), list(range(1, 17)))
        with self.assertRaises(ValueError):
            ml.map_csv_columns(["Zone a", "Zone b"], cfg)
        path = self.write_csv(["Date", "Time", "Zone a", "Zone b"], [["2026-10-01", "10:00:00", "1", "2"]])
        out = list(ml.parse_logger_csv(path, cfg, ch_map=[3, 9]))
        self.assertEqual([c["ch"] for c in out[0]["channels"]], [3, 9])

    def test_upload_csv_end_to_end(self):
        srv = FakeServer()
        try:
            cfg = make_cfg(platform_url=srv.url, platform_api_key="k", outbox_path=os.path.join(self.dir, "o.sqlite3"))
            path = self.write_csv(["Date", "Time", "CH01 (°C)"],
                                  [["2026-10-01", f"10:00:{s:02d}", str(s)] for s in range(0, 60, 5)])
            self.assertEqual(ml.upload_csv(cfg, [os.path.join(self.dir, "scanner_2026-10-*.csv")], log=self.log), 0)
            sent = [r for req in srv.requests for r in req["body"]["readings"]]
            self.assertEqual(len(sent), 12)
        finally:
            srv.close()


class TestCsvLogger(TempDirCase):
    def test_new_file_when_columns_change(self):
        cfg = make_cfg(log_folder=self.dir, channel_count=2)
        lg = ml.CsvLogger(cfg)
        t = datetime(2026, 12, 10, 10, 0, tzinfo=IST)
        rd = make_reading(t, n=2)
        lg.write(rd)
        lg.write(rd)
        self.assertTrue(lg.current_path.endswith("scanner_2026-12-10.csv"))
        rd["channels"][1]["name"] = "Renamed"
        lg.write(rd)
        self.assertTrue(lg.current_path.endswith("scanner_2026-12-10_2.csv"))
        rd["channels"][1]["name"] = "CH02"
        lg.write(rd)  # back to the first layout -> first file again
        self.assertTrue(lg.current_path.endswith("scanner_2026-12-10.csv"))
        with open(lg.current_path, encoding="utf-8-sig") as f:
            self.assertEqual(len(f.read().strip().splitlines()), 4)


if __name__ == "__main__":
    unittest.main()
