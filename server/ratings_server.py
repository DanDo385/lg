"""Ratings service for the TV home screen.

Stores the scores you give shows and movies in a SQLite database
(data/ratings.db in this repo by default). The TV app talks to it over the
home network.

  GET  /health            -> {"ok": true, "now": <unix ms>}, so the TV can check its clock
  GET  /ratings           -> {"ratings": [...]} newest first
  POST /ratings           -> save or replace one score (JSON body, see save())
  DELETE /ratings/<key>   -> remove a score

Every request except /health needs the header `Authorization: Bearer <token>`,
where the token is the contents of LG_HOME_TOKEN_FILE (written by tools/build).

Run: python3 server/ratings_server.py [--host 0.0.0.0] [--port 8787] [--db data/ratings.db]
"""
from __future__ import annotations

import argparse
import hmac
import json
import os
import re
import sqlite3
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

TRAILER_KEY = re.compile(r"[A-Za-z0-9_-]{6,20}")
# The trailer player: a plain YouTube embed driven by postMessage. It turns captions
# off and tells the launcher when the video ends or can't play; the launcher decides
# whether to replay it or move on to the next title. The player is taller than
# the window: YouTube letterboxes the video into the middle, so its title bar,
# logo and "More videos" fall in the bars, which are cut off.
TRAILER_PAGE = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Trailer</title>
<style>
html,body{margin:0;height:100%;background:#000;overflow:hidden}
/* taller than the screen: YouTube's title bar and logo fall outside and are cropped */
iframe{position:absolute;left:0;top:-14%;width:100%;height:128%;border:0;pointer-events:none}
</style>
</head><body><iframe id="player" src="{src}" allow="autoplay; encrypted-media" tabindex="-1"></iframe>
<script>
// A plain embed (the IFrame API's origin check fails inside the TV app), driven by
// postMessage: keep captions off however the account is set.
var player = document.getElementById("player");
function send(func, args) {
  player.contentWindow.postMessage(JSON.stringify({event: "command", func: func, args: args || []}), "*");
}
// YouTube posts its events back once we're listening. Tell the launcher when the
// video won't play here (usually embedding blocked: it shows the backdrop) and when
// it has finished (it moves on, or asks for a replay with "lg-home:trailer-replay").
var ended = false;
function tell(what) { if (window.parent !== window) window.parent.postMessage("lg-home:trailer-" + what, "*"); }
window.addEventListener("message", function (e) {
  if (e.data === "lg-home:trailer-replay") { ended = false; send("seekTo", [0, true]); send("playVideo"); return; }
  var d; try { d = JSON.parse(e.data); } catch (x) { return; }
  if (!d) return;
  if (d.event === "onError") { tell("unavailable"); return; }
  var state = d.event === "onStateChange" ? d.info
    : d.event === "infoDelivery" && d.info && "playerState" in d.info ? d.info.playerState : null;
  if (state === 1) ended = false;                          // playing
  if (state === 0 && !ended) { ended = true; tell("ended"); } // finished
});
player.addEventListener("load", function () {
  player.contentWindow.postMessage(JSON.stringify({event: "listening", id: 1}), "*");
  var tries = 0, timer = setInterval(function () {
    send("unloadModule", ["captions"]);
    send("unloadModule", ["cc"]);
    if (++tries > 10) clearInterval(timer);
  }, 1000);
});
</script>
</body></html>
"""

REPO = Path(__file__).resolve().parent.parent
DEFAULT_DB = REPO / "data" / "ratings.db"
DEFAULT_TOKEN_FILE = Path.home() / ".config" / "lg-home" / "token"

# Scores run from 1 to 10 in half points (7, 7.5, 8 ...). The first version kept 1 to 5
# stars in a table named "ratings"; that table is dropped (scores were reset with the
# new scale). Tables made before half points held whole numbers only and are rebuilt
# with a REAL column (see migrate()); their scores carry over unchanged.
SCHEMA = """
DROP TABLE IF EXISTS ratings;
CREATE TABLE IF NOT EXISTS scores (
  key        TEXT PRIMARY KEY,          -- "movie:<tmdb id>" or "tv:<tmdb id>"
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  tmdb_id    INTEGER NOT NULL,
  title      TEXT NOT NULL,
  year       TEXT,
  service    TEXT,                      -- webOS app id it was watched on
  score      REAL NOT NULL CHECK (score BETWEEN 1 AND 10 AND score * 2 = CAST(score * 2 AS INTEGER)),
  source     TEXT NOT NULL CHECK (source IN ('after-watching', 'browsing')),
  genres     TEXT NOT NULL DEFAULT '[]',-- TMDB genre ids, JSON array
  rated_at   INTEGER NOT NULL           -- unix ms, from the TV
);
"""

FIELDS = ("key", "media_type", "tmdb_id", "title", "year", "service", "score", "source", "genres", "rated_at")


class ValidationError(ValueError):
    pass


def connect(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    # One request at a time (HTTPServer), so sharing the connection across threads is safe.
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.executescript(SCHEMA)
    migrate(conn)
    return conn


def migrate(conn: sqlite3.Connection) -> None:
    """Rebuild a whole-number scores table (before half points) with the current schema."""
    sql = conn.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'scores'").fetchone()[0]
    if "score      REAL" in sql:
        return
    create = SCHEMA[SCHEMA.index("CREATE TABLE"):].replace("IF NOT EXISTS scores", "scores_new", 1)
    with conn:
        conn.execute(create)
        conn.execute(f"INSERT INTO scores_new ({', '.join(FIELDS)}) SELECT {', '.join(FIELDS)} FROM scores")
        conn.execute("DROP TABLE scores")
        conn.execute("ALTER TABLE scores_new RENAME TO scores")


def validate(body: object) -> dict:
    if not isinstance(body, dict):
        raise ValidationError("body must be a JSON object")
    media_type = body.get("type")
    if media_type not in ("movie", "tv"):
        raise ValidationError("type must be 'movie' or 'tv'")
    tmdb_id = body.get("id")
    if not isinstance(tmdb_id, int) or isinstance(tmdb_id, bool) or tmdb_id <= 0:
        raise ValidationError("id must be a positive TMDB id")
    title = body.get("title")
    if not isinstance(title, str) or not title.strip():
        raise ValidationError("title is required")
    score = body.get("score")
    if (not isinstance(score, (int, float)) or isinstance(score, bool)
            or not 1 <= score <= 10 or not float(score * 2).is_integer()):
        raise ValidationError("score must be from 1 to 10 in half points (7, 7.5, 8 ...)")
    score = int(score) if float(score).is_integer() else float(score)
    source = body.get("source")
    if source not in ("after-watching", "browsing"):
        raise ValidationError("source must be 'after-watching' or 'browsing'")
    genres = body.get("genres") or []
    if not isinstance(genres, list) or not all(isinstance(g, int) for g in genres):
        raise ValidationError("genres must be a list of TMDB genre ids")
    rated_at = body.get("ratedAt")
    if not isinstance(rated_at, int) or isinstance(rated_at, bool):
        rated_at = int(time.time() * 1000)
    return {
        "key": f"{media_type}:{tmdb_id}",
        "media_type": media_type,
        "tmdb_id": tmdb_id,
        "title": title.strip(),
        "year": str(body.get("year") or "")[:4],
        "service": str(body.get("appId") or "")[:200],
        "score": score,
        "source": source,
        "genres": json.dumps(genres),
        "rated_at": rated_at,
    }


def save(conn: sqlite3.Connection, row: dict) -> None:
    # A later score replaces an earlier one; an older queued score never overwrites a newer one.
    conn.execute(
        f"INSERT INTO scores ({', '.join(FIELDS)}) VALUES ({', '.join('?' for _ in FIELDS)}) "
        "ON CONFLICT(key) DO UPDATE SET "
        + ", ".join(f"{f}=excluded.{f}" for f in FIELDS if f != "key")
        + " WHERE excluded.rated_at >= scores.rated_at",
        [row[f] for f in FIELDS],
    )
    conn.commit()


def to_json(r: sqlite3.Row) -> dict:
    return {
        "key": r["key"],
        "type": r["media_type"],
        "id": r["tmdb_id"],
        "title": r["title"],
        "year": r["year"],
        "appId": r["service"],
        "score": int(r["score"]) if float(r["score"]).is_integer() else r["score"],
        "source": r["source"],
        "genres": json.loads(r["genres"]),
        "ratedAt": r["rated_at"],
    }


def make_handler(conn: sqlite3.Connection, token: str):
    class Handler(BaseHTTPRequestHandler):
        server_version = "lg-home-ratings/1"

        def log_message(self, fmt, *args):  # one line per request, no bodies
            print(f"{self.address_string()} {fmt % args}", flush=True)

        def _send(self, status: int, payload: dict) -> None:
            data = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            # The TV app runs from file://, so its Origin is "null".
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.end_headers()
            self.wfile.write(data)

        def _authorized(self) -> bool:
            got = self.headers.get("Authorization", "")
            if hmac.compare_digest(got, f"Bearer {token}"):
                return True
            self._send(401, {"error": "missing or wrong token"})
            return False

        def do_OPTIONS(self):
            self._send(204, {})

        def _trailer(self) -> None:
            # A page with a real http address that embeds a YouTube trailer. The TV app
            # loads from file://, which YouTube refuses (error 153), so it frames this.
            key = (parse_qs(urlsplit(self.path).query).get("v") or [""])[0]
            if not TRAILER_KEY.fullmatch(key):
                return self._send(400, {"error": "v must be a YouTube video id"})
            body = TRAILER_PAGE.replace("{src}", "https://www.youtube-nocookie.com/embed/" + key
                                 + "?autoplay=1&controls=0&rel=0&playsinline=1&iv_load_policy=3"
                                 "&cc_load_policy=0&disablekb=1&fs=0&enablejsapi=1").encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            # "now" lets the TV compare its clock with this computer's: after being off
            # the TV can come back years early, and every HTTPS site then fails its checks.
            if self.path == "/health":
                return self._send(200, {"ok": True, "now": int(time.time() * 1000)})
            if self.path.startswith("/trailer?"):
                return self._trailer()
            if self.path != "/ratings":
                return self._send(404, {"error": "not found"})
            if not self._authorized():
                return
            rows = conn.execute("SELECT * FROM scores ORDER BY rated_at DESC").fetchall()
            self._send(200, {"ratings": [to_json(r) for r in rows]})

        def do_POST(self):
            if self.path != "/ratings":
                return self._send(404, {"error": "not found"})
            if not self._authorized():
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if length > 64 * 1024:
                    raise ValidationError("body too large")
                row = validate(json.loads(self.rfile.read(length) or b"null"))
            except (ValidationError, json.JSONDecodeError, ValueError) as e:
                return self._send(400, {"error": str(e)})
            save(conn, row)
            saved = conn.execute("SELECT * FROM scores WHERE key = ?", (row["key"],)).fetchone()
            self._send(200, {"rating": to_json(saved)})

        def do_DELETE(self):
            if not self.path.startswith("/ratings/"):
                return self._send(404, {"error": "not found"})
            if not self._authorized():
                return
            key = unquote(self.path[len("/ratings/"):])
            cur = conn.execute("DELETE FROM scores WHERE key = ?", (key,))
            conn.commit()
            self._send(200, {"deleted": cur.rowcount})

    return Handler


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--db", type=Path, default=Path(os.environ.get("LG_HOME_DB", DEFAULT_DB)))
    args = ap.parse_args()

    token_file = Path(os.environ.get("LG_HOME_TOKEN_FILE", DEFAULT_TOKEN_FILE))
    token = token_file.read_text().strip()
    if len(token) < 16:
        raise SystemExit(f"{token_file} must hold a token of at least 16 characters (run tools/build)")

    conn = connect(args.db)
    server = HTTPServer((args.host, args.port), make_handler(conn, token))
    print(f"ratings: serving {args.db} on {args.host}:{args.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
