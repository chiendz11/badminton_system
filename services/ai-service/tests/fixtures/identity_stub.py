"""Test-only Identity account lookup for the live Booking Core container."""

import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

SERVICE_TOKEN = os.environ["INTERNAL_SERVICE_TOKEN"]
ACCOUNT_ROLES = json.loads(os.environ["IDENTITY_TEST_ACCOUNT_ROLES"])
AUTH_VERSION = int(os.environ["IDENTITY_TEST_AUTH_VERSION"])
PUBLIC_JWKS = os.environ["IDENTITY_TEST_PUBLIC_JWKS"]
LOOKUP_PATH = "/internal/identity/users/"


class AccountHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/.well-known/jwks.json":
            self.send_json(PUBLIC_JWKS.encode())
            return
        if not path.startswith(LOOKUP_PATH):
            self.send_error(404)
            return
        if not hmac.compare_digest(
            self.headers.get("x-internal-token", "").encode(), SERVICE_TOKEN.encode()
        ):
            self.send_error(401)
            return

        user_id = unquote(path.removeprefix(LOOKUP_PATH))
        role = ACCOUNT_ROLES.get(user_id)
        if role is None:
            self.send_error(404)
            return

        body = json.dumps(
            {
                "userId": user_id,
                "role": role,
                "isActive": True,
                "isVerified": True,
                "version": 1,
                "authVersion": AUTH_VERSION,
            }
        ).encode()
        self.send_json(body)

    def send_json(self, body):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    with ThreadingHTTPServer(("0.0.0.0", 8084), AccountHandler) as server:
        print("Identity test stub ready", flush=True)
        server.serve_forever()
