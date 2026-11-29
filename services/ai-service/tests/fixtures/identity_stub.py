"""Test-only OAuth issuer and account API for the live Booking Core container."""

import hmac
import json
import os
from base64 import b64decode
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlsplit

import jwt

CLIENT_ID = "booking-core"
CLIENT_SECRET = os.environ["M2M_CLIENT_SECRET"]
ACCOUNT_ROLES = json.loads(os.environ["IDENTITY_TEST_ACCOUNT_ROLES"])
AUTH_VERSION = int(os.environ["IDENTITY_TEST_AUTH_VERSION"])
PRIVATE_KEY = os.environ["IDENTITY_TEST_PRIVATE_KEY"]
PUBLIC_JWKS = json.loads(os.environ["IDENTITY_TEST_PUBLIC_JWKS"])
JWK = jwt.PyJWK.from_dict(PUBLIC_JWKS["keys"][0])
ISSUER = "badminton-identity"
AUDIENCE = "badminton-identity-api"
SCOPE = "identity:users:read"
LOOKUP_PATH = "/internal/identity/users/"


class AccountHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/oauth/token":
            self.send_error(404)
            return
        try:
            auth = self.headers.get("Authorization", "")
            scheme, encoded = auth.split(" ", 1)
            credentials = b64decode(encoded, validate=True)
        except ValueError:
            self.send_error(401)
            return
        if scheme != "Basic" or not hmac.compare_digest(
            credentials, f"{CLIENT_ID}:{CLIENT_SECRET}".encode()
        ):
            self.send_error(401)
            return
        data = parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
        if data != {
            "grant_type": ["client_credentials"], "audience": [AUDIENCE], "scope": [SCOPE]
        }:
            self.send_error(400)
            return

        now = datetime.now(timezone.utc)
        access_token = jwt.encode(
            {
                "iss": ISSUER, "aud": AUDIENCE, "sub": CLIENT_ID, "token_use": "m2m",
                "scope": SCOPE, "iat": now, "exp": now + timedelta(seconds=300),
            },
            PRIVATE_KEY, algorithm="RS256", headers={"kid": JWK.key_id},
        )
        self.send_json(
            {"access_token": access_token, "token_type": "Bearer", "expires_in": 300, "scope": SCOPE},
            no_store=True,
        )

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/.well-known/jwks.json":
            self.send_json(PUBLIC_JWKS)
            return
        if not path.startswith(LOOKUP_PATH):
            self.send_error(404)
            return
        scheme, _, token = self.headers.get("Authorization", "").partition(" ")
        if scheme != "Bearer":
            self.send_error(401)
            return
        try:
            claims = jwt.decode(
                token, JWK.key, algorithms=["RS256"], issuer=ISSUER, audience=AUDIENCE,
                options={"require": ["exp", "iat", "sub"], "strict_aud": True},
            )
        except jwt.InvalidTokenError:
            self.send_error(401)
            return
        if (
            claims.get("token_use") != "m2m" or claims["sub"] != CLIENT_ID
            or "role" in claims or "authVersion" in claims
        ):
            self.send_error(401)
            return
        if SCOPE not in claims.get("scope", "").split():
            self.send_error(403)
            return

        user_id = unquote(path.removeprefix(LOOKUP_PATH))
        role = ACCOUNT_ROLES.get(user_id)
        if role is None:
            self.send_error(404)
            return

        self.send_json(
            {
                "userId": user_id,
                "role": role,
                "isActive": True,
                "isVerified": True,
                "version": 1,
                "authVersion": AUTH_VERSION,
            }
        )

    def send_json(self, data, *, no_store=False):
        body = json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        if no_store:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    with ThreadingHTTPServer(("0.0.0.0", 8084), AccountHandler) as server:
        print("Identity test stub ready", flush=True)
        server.serve_forever()
