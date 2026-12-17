"""Smoke tests for the ratings service: run a real server on a free port with a
temporary database and talk to it over HTTP, the way the TV does.

  python3 -I -m unittest discover -s tests
"""
import json
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from http.server import HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "server"))
import ratings_server  # noqa: E402

TOKEN = "test-token-0123456789"


class RatingsServerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "ratings.db"
        self.conn = ratings_server.connect(self.db)
        self.server = HTTPServer(("127.0.0.1", 0), ratings_server.make_handler(self.conn, TOKEN))
        self.server.RequestHandlerClass.log_message = lambda *a: None
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.conn.close()
        self.tmp.cleanup()

    def call(self, method, path, body=None, token=TOKEN):
        req = urllib.request.Request(self.base + path, method=method)
        if token:
            req.add_header("Authorization", f"Bearer {token}")
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, data, timeout=5) as r:
                return r.status, json.loads(r.read() or b"{}"), dict(r.headers)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}"), dict(e.headers)

    def rating(self, **over):
        body = {"type": "movie", "id": 27205, "title": "Inception", "year": "2010",
                "appId": "netflix", "score": 8, "source": "browsing", "genres": [28, 878], "ratedAt": 1000}
        body.update(over)
        return body

    def test_health_needs_no_token(self):
        before = time.time() * 1000
        status, body, _ = self.call("GET", "/health", token=None)
        self.assertEqual((status, body["ok"]), (200, True))
        self.assertTrue(before <= body["now"] <= before + 5000, body)

    def test_rejects_missing_and_wrong_token(self):
        self.assertEqual(self.call("GET", "/ratings", token=None)[0], 401)
        self.assertEqual(self.call("GET", "/ratings", token="nope")[0], 401)
        self.assertEqual(self.call("POST", "/ratings", self.rating(), token="nope")[0], 401)

    def test_save_then_list(self):
        status, body, headers = self.call("POST", "/ratings", self.rating())
        self.assertEqual(status, 200)
        self.assertEqual(body["rating"]["key"], "movie:27205")
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")
        status, body, _ = self.call("GET", "/ratings")
        self.assertEqual(status, 200)
        self.assertEqual(len(body["ratings"]), 1)
        r = body["ratings"][0]
        self.assertEqual((r["title"], r["score"], r["genres"], r["appId"]), ("Inception", 8, [28, 878], "netflix"))

    def test_lands_in_sqlite_file(self):
        self.call("POST", "/ratings", self.rating(score=10, source="after-watching"))
        row = sqlite3.connect(self.db).execute("SELECT title, score, source FROM scores").fetchone()
        self.assertEqual(row, ("Inception", 10, "after-watching"))

    def test_old_five_star_table_is_dropped(self):
        old = Path(self.tmp.name) / "old.db"
        c = sqlite3.connect(old)
        c.execute("CREATE TABLE ratings (key TEXT PRIMARY KEY, stars INTEGER)")
        c.execute("INSERT INTO ratings VALUES ('movie:1', 5)")
        c.commit()
        c.close()
        conn = ratings_server.connect(old)
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        conn.close()
        self.assertEqual(tables, {"scores"})

    def test_half_points(self):
        for score in (7.5, 1.5, 9.5):
            status, body, _ = self.call("POST", "/ratings", self.rating(score=score))
            self.assertEqual(status, 200, body)
        self.call("POST", "/ratings", self.rating(type="tv", score=8.0))
        _, body, _ = self.call("GET", "/ratings")
        self.assertEqual(sorted((r["key"], r["score"]) for r in body["ratings"]), [("movie:27205", 9.5), ("tv:27205", 8)])
        self.assertIsInstance([r for r in body["ratings"] if r["key"] == "tv:27205"][0]["score"], int)  # 8, not 8.0

    def test_whole_number_table_is_rebuilt_for_half_points(self):
        old = Path(self.tmp.name) / "whole.db"
        c = sqlite3.connect(old)
        c.executescript(ratings_server.SCHEMA.replace("score      REAL NOT NULL CHECK (score BETWEEN 1 AND 10 AND score * 2 = CAST(score * 2 AS INTEGER))",
                                                     "score      INTEGER NOT NULL CHECK (score BETWEEN 1 AND 10)"))
        c.execute("INSERT INTO scores VALUES ('movie:1', 'movie', 1, 'Old', '2001', 'netflix', 8, 'browsing', '[]', 1)")
        c.commit()
        c.close()
        conn = ratings_server.connect(old)
        sql = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'scores'").fetchone()[0]
        rows = conn.execute("SELECT key, score FROM scores").fetchall()
        with self.assertRaises(sqlite3.IntegrityError):
            conn.execute("INSERT INTO scores VALUES ('movie:2', 'movie', 2, 'Bad', '', '', 7.25, 'browsing', '[]', 1)")
        conn.execute("INSERT INTO scores VALUES ('movie:3', 'movie', 3, 'Half', '', '', 7.5, 'browsing', '[]', 1)")
        conn.close()
        self.assertIn("score      REAL", sql)
        self.assertEqual([tuple(r) for r in rows], [("movie:1", 8)])  # kept as it was
        ratings_server.connect(old).close()  # a second start leaves it alone

    def test_newer_score_replaces_older_never_the_reverse(self):
        self.call("POST", "/ratings", self.rating(score=2, ratedAt=2000))
        self.call("POST", "/ratings", self.rating(score=9, ratedAt=3000))
        self.call("POST", "/ratings", self.rating(score=1, ratedAt=2500))  # a stale queued score
        _, body, _ = self.call("GET", "/ratings")
        self.assertEqual([r["score"] for r in body["ratings"]], [9])

    def test_movie_and_show_with_same_id_are_separate(self):
        self.call("POST", "/ratings", self.rating())
        self.call("POST", "/ratings", self.rating(type="tv", title="Some show"))
        _, body, _ = self.call("GET", "/ratings")
        self.assertEqual(sorted(r["key"] for r in body["ratings"]), ["movie:27205", "tv:27205"])

    def test_rejects_bad_input(self):
        for bad in (self.rating(score=0), self.rating(score=11), self.rating(score=3.25), self.rating(score=0.5),
                    self.rating(score=10.5), self.rating(score="7"), self.rating(score=True),
                    self.rating(type="game"), self.rating(id="27205"), self.rating(id=-1),
                    self.rating(title=" "), self.rating(source="other"), self.rating(genres=["x"])):
            status, body, _ = self.call("POST", "/ratings", bad)
            self.assertEqual(status, 400, bad)
            self.assertIn("error", body)
        self.assertEqual(self.call("GET", "/ratings")[1]["ratings"], [])

    def test_delete(self):
        self.call("POST", "/ratings", self.rating())
        status, body, _ = self.call("DELETE", "/ratings/movie:27205")
        self.assertEqual((status, body), (200, {"deleted": 1}))
        self.assertEqual(self.call("GET", "/ratings")[1]["ratings"], [])

    def test_preflight_allows_the_tv(self):
        status, _, headers = self.call("OPTIONS", "/ratings", token=None)
        self.assertEqual(status, 204)
        self.assertIn("Authorization", headers.get("Access-Control-Allow-Headers", ""))

    def test_trailer_page_embeds_youtube_without_a_token(self):
        with urllib.request.urlopen(self.base + "/trailer?v=qbkEtYz9acA", timeout=5) as r:
            page = r.read().decode()
            self.assertEqual(r.status, 200)
            self.assertTrue(r.headers["Content-Type"].startswith("text/html"))
        self.assertIn('embed/qbkEtYz9acA?', page)
        self.assertIn('send("unloadModule", ["captions"])', page)  # no captions over the trailer
        self.assertIn('tell("ended")', page)                      # the launcher hears when it ends
        self.assertNotIn("loop=1", page)                          # it decides whether to replay
        self.assertIn("height:128%", page)                # YouTube's title bar and logo cropped off

    def test_trailer_page_rejects_anything_but_a_video_id(self):
        for bad in ("", "a\"><script>", "x" * 40):
            status, _, _ = self.call("GET", "/trailer?v=" + urllib.parse.quote(bad), token=None)
            self.assertEqual(status, 400, bad)


if __name__ == "__main__":
    unittest.main()
