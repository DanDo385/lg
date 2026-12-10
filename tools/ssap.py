"""Send one raw SSAP request to the paired LG TV and print the full response.

Uses alga's stored pairing key (~/.config/alga/config.json). Run with alga's Python:
  ssap.py <uri> [json-payload]
"""
import json
import ssl
import sys

from websocket import WebSocket

from alga import config
from alga.payloads import get_hello_data


def main() -> int:
    uri = sys.argv[1]
    payload = json.loads(sys.argv[2]) if len(sys.argv) > 2 else None
    cfg = config.get()
    tv = cfg["tvs"][cfg["default_tv"]]
    ws = WebSocket(sslopt={"cert_reqs": ssl.CERT_NONE})
    ws.connect(f"wss://{tv['hostname']}:3001/", suppress_origin=True, timeout=15)
    try:
        ws.send(json.dumps(get_hello_data(tv["key"])))
        json.loads(ws.recv())
        req = {"type": "request", "id": "r1", "uri": uri}
        if payload is not None:
            req["payload"] = payload
        ws.send(json.dumps(req))
        resp = json.loads(ws.recv())
    finally:
        ws.close()
    print(json.dumps(resp, indent=2))
    return 0 if resp.get("payload", {}).get("returnValue") else 1


if __name__ == "__main__":
    sys.exit(main())
