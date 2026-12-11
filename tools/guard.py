"""Keep the custom home screen in front.

Watches the TV's foreground app over SSAP. When LG's own home (the Home button),
a shortcut-button app or any app that isn't one of yours comes up, it opens the
custom launcher instead. Settings, inputs (Source), Developer Mode and system
screens are left alone. Reconnects when the TV turns off and on.

Run with alga's Python (tools/guard). Logs every foreground change.
"""
import json
import ssl
import sys
import time

from websocket import WebSocket, WebSocketTimeoutException

from alga import config
from alga.payloads import get_hello_data

LAUNCHER = "local.home.launcher"
# The apps on the custom home screen (launcher/apps.js) plus what Settings opens.
YOURS = {
    LAUNCHER,
    "netflix",
    "youtube.leanback.v4",
    "amazon",
    "com.wbd.stream",
    "com.cbs-all-access.webapp.prod",
    "com.apple.appletv",
    "com.peacock.tv",
}
# LG's home screens and content apps the remote's buttons open: always replaced.
LG_HOME = {
    "com.webos.app.discovery",   # webOS home (Home button)
    "com.webos.app.home",
    "com.webos.app.homeboard",
    "com.webos.app.launcher",
    "com.webos.app.lgchannels",
    "com.webos.app.sports",
    "com.webos.app.voice",
    "com.webos.app.searchapp",
    "com.webos.app.membership",
}


def wanted(app_id: str) -> bool:
    """True to leave the app in front. LG system screens (Settings, inputs from
    Source, Developer Mode, updates) stay; LG home/content apps and any other
    installed app (Disney+, ...) are replaced by the launcher."""
    if not app_id or app_id in YOURS:
        return True
    if app_id in LG_HOME:
        return False
    return app_id.startswith(("com.webos.", "com.palm.", "com.lge."))


def log(msg: str) -> None:
    print(time.strftime("%Y-%m-%d %H:%M:%S"), msg, flush=True)


def watch(tv: dict, state: dict) -> None:
    ws = WebSocket(sslopt={"cert_reqs": ssl.CERT_NONE})
    ws.connect(f"wss://{tv['hostname']}:3001/", suppress_origin=True, timeout=10)
    try:
        ws.send(json.dumps(get_hello_data(tv["key"])))
        json.loads(ws.recv())
        ws.send(json.dumps({"type": "subscribe", "id": "fg",
                            "uri": "ssap://com.webos.applicationManager/getForegroundAppInfo"}))
        lost_at, state["lost_at"] = state["lost_at"], None
        just_turned_on = lost_at is not None and time.time() - lost_at > 60
        log("connected" + (" (TV was off)" if just_turned_on else ""))
        ws.settimeout(30)
        last = None
        first = True
        silent = 0
        while True:
            try:
                msg = json.loads(ws.recv())
                silent = 0
            except WebSocketTimeoutException:
                # Quiet for 30s: ask the TV something. Quiet for another 30s: it's gone
                # (a TV that loses power doesn't always close the connection).
                silent += 1
                if silent >= 2:
                    raise ConnectionError("TV stopped answering")
                ws.send(json.dumps({"type": "request", "id": "alive",
                                    "uri": "ssap://com.webos.applicationManager/getForegroundAppInfo"}))
                continue
            if msg.get("id") != "fg":
                continue
            app_id = msg.get("payload", {}).get("appId", "")
            if app_id == last:
                continue
            last = app_id
            # The TV was off: start on the custom home screen whatever LG opened (live TV, an input).
            turned_on = first and just_turned_on and app_id not in YOURS
            first = False
            if wanted(app_id) and not turned_on:
                log(f"front: {app_id or '(none)'}")
                continue
            log(f"front: {app_id} -> opening the custom home screen")
            ws.send(json.dumps({"type": "request", "id": "launch",
                                "uri": "ssap://system.launcher/launch", "payload": {"id": LAUNCHER}}))
    finally:
        ws.close()


def main() -> int:
    cfg = config.get()
    tv = cfg["tvs"][cfg["default_tv"]]
    # lost_at: when the TV stopped answering. None at start, so a restart of this
    # guard never overrides what's on screen.
    state = {"lost_at": None}
    while True:
        try:
            watch(tv, state)
        except Exception as err:  # TV off, Wi-Fi drop, TLS timeout: try again shortly
            if state["lost_at"] is None:
                log(f"disconnected: {type(err).__name__}: {err}")
                state["lost_at"] = time.time()
        time.sleep(5)


if __name__ == "__main__":
    sys.exit(main())
