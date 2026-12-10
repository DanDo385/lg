"""Call an internal luna:// service on the paired LG TV.

webOS refuses setSystemSettings from remote (SSAP) clients, but an alert button's
onClick runs a luna:// URI with system rights. This creates an alert whose button
fires the call, triggers it, then closes the alert. Usage:
  luna.py <luna-uri> <json-params>
"""
import json
import ssl
import sys

from websocket import WebSocket

from alga import config
from alga.payloads import get_hello_data


def call(ws: WebSocket, rid: str, uri: str, payload: dict) -> dict:
    ws.send(json.dumps({"type": "request", "id": rid, "uri": uri, "payload": payload}))
    while True:
        msg = json.loads(ws.recv())
        if msg.get("id") == rid:
            return msg


def main() -> int:
    luna_uri, params = sys.argv[1], json.loads(sys.argv[2])
    cfg = config.get()
    tv = cfg["tvs"][cfg["default_tv"]]
    ws = WebSocket(sslopt={"cert_reqs": ssl.CERT_NONE})
    ws.connect(f"wss://{tv['hostname']}:3001/", suppress_origin=True, timeout=15)
    try:
        ws.send(json.dumps(get_hello_data(tv["key"])))
        json.loads(ws.recv())
        button = {"label": "ok", "focus": True, "buttonType": "ok",
                  "onClick": luna_uri, "params": params}
        alert = call(ws, "a1", "ssap://system.notifications/createAlert",
                     {"title": "", "message": " ", "modal": False, "buttons": [button],
                      "onclose": {"uri": luna_uri, "params": params},
                      "onfail": {"uri": luna_uri, "params": params}})
        print(json.dumps(alert))
        alert_id = alert.get("payload", {}).get("alertId")
        if not alert_id:
            return 1
        closed = call(ws, "a2", "ssap://system.notifications/closeAlert", {"alertId": alert_id})
        print(json.dumps(closed))
    finally:
        ws.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
