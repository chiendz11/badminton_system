import asyncio
import json
import re
from dataclasses import dataclass
from time import monotonic

import httpx
import jwt
from fastapi import HTTPException

KID = re.compile(r"[A-Za-z0-9_-]{1,128}")
COMPONENT = re.compile(r"[A-Za-z0-9_-]+")
TTL_SECONDS = 300
COOLDOWN_SECONDS = 10
MAX_JWKS_BYTES = 65_536


@dataclass(frozen=True)
class Actor:
    user_id: str
    role: str
    name: str
    loyalty_points: int = 0


def public_keys(document):
    entries = document.get("keys") if isinstance(document, dict) else None
    if not isinstance(entries, list) or not 1 <= len(entries) <= 32:
        raise ValueError("JWKS must contain 1–32 public keys")
    result = {}
    for entry in entries:
        if not isinstance(entry, dict):
            raise ValueError("Invalid JWK")
        if {"d", "p", "q", "dp", "dq", "qi", "oth"} & entry.keys():
            raise ValueError("Invalid RSA public JWK")
        # Keycloak publishes RSA-OAEP encryption keys alongside RS256 signing keys.
        if entry.get("kty") == "RSA" and entry.get("use") == "enc":
            continue
        kid, modulus, exponent = entry.get("kid"), entry.get("n"), entry.get("e")
        if (
            entry.get("kty") != "RSA"
            or entry.get("use") != "sig"
            or entry.get("alg") != "RS256"
            or not isinstance(kid, str)
            or not KID.fullmatch(kid)
            or kid in result
            or not isinstance(modulus, str)
            or len(modulus) > 1400
            or not COMPONENT.fullmatch(modulus)
            or not isinstance(exponent, str)
            or len(exponent) > 16
            or not COMPONENT.fullmatch(exponent)
        ):
            raise ValueError("Invalid RSA public JWK")
        key = jwt.PyJWK.from_dict(entry, algorithm="RS256").key
        if key.key_size < 2048:
            raise ValueError("RSA keys must be at least 2048 bits")
        result[kid] = key
    if not result:
        raise ValueError("JWKS must contain at least one RS256 signing key")
    return result


class JwtVerifier:
    def __init__(self, config, *, transport=None, clock=monotonic):
        self.config = config
        self.transport = transport
        self.clock = clock
        static = config.identity_test_jwks
        self.static = static is not None
        self.keys = public_keys(static) if self.static else {}
        self.expires_at = 0.0
        self.retry_at = 0.0
        self.refresh_failed = False
        self.lock = asyncio.Lock()

    async def refresh(self, kid):
        async with self.lock:
            now = self.clock()
            if now < self.expires_at and kid in self.keys:
                return
            if now < self.retry_at:
                if self.refresh_failed or now >= self.expires_at:
                    raise HTTPException(503, "Không thể tải khóa công khai của Identity")
                return
            self.retry_at = now + COOLDOWN_SECONDS
            try:
                async with (
                    asyncio.timeout(3),
                    httpx.AsyncClient(transport=self.transport, trust_env=False) as client,
                    client.stream(
                        "GET",
                        self.config.identity_jwks_url,
                        headers={"Accept": "application/json", "Cache-Control": "no-cache"},
                    ) as response,
                ):
                    response.raise_for_status()
                    body = bytearray()
                    async for chunk in response.aiter_bytes():
                        body.extend(chunk)
                        if len(body) > MAX_JWKS_BYTES:
                            raise ValueError("JWKS too large")
                    self.keys = public_keys(json.loads(body))
                self.expires_at = self.clock() + TTL_SECONDS
                self.refresh_failed = False
            except (httpx.HTTPError, ValueError, TimeoutError, jwt.PyJWTError):
                self.refresh_failed = True
                raise HTTPException(503, "Không thể tải khóa công khai của Identity") from None

    async def verify(self, token: str) -> Actor:
        try:
            if len(token) > 8192:
                raise ValueError("Invalid token")
            header = jwt.get_unverified_header(token)
            kid = header.get("kid")
            if header.get("alg") != "RS256" or not isinstance(kid, str) or not KID.fullmatch(kid):
                raise ValueError("Invalid token header")
            if not self.static and (self.clock() >= self.expires_at or kid not in self.keys):
                await self.refresh(kid)
            data = jwt.decode(
                token,
                self.keys[kid],
                algorithms=["RS256"],
                issuer=self.config.jwt_issuer,
                audience=self.config.jwt_audience,
                options={"require": ["sub", "exp", "iss", "aud"]},
            )
            sub = data["sub"]
            if "role" in data:
                role = data.get("role")
            elif isinstance(data.get("realm_access"), dict) and isinstance(data["realm_access"].get("roles"), list):
                realm_roles = data["realm_access"]["roles"]
                role = next(
                    (c for c in ("super_admin", "center_manager", "staff", "user") if c in realm_roles),
                    "user",
                )
            else:
                role = None
            points = data.get("loyaltyPoints", 0)
            has_realm_access = isinstance(data.get("realm_access"), dict)
            version = data["authVersion"] if "authVersion" in data else (0 if has_realm_access else None)
            aud = data["aud"]
            aud_matches = aud == self.config.jwt_audience or (
                isinstance(aud, list) and self.config.jwt_audience in aud
            )
            if (
                data.get("token_use", "user") != "user"
                or not aud_matches
                or not isinstance(sub, str)
                or not 1 <= len(sub) <= 128
                or role not in {"user", "staff", "center_manager", "super_admin"}
                or type(points) is not int
                or not 0 <= points <= 2**53 - 1
                or type(version) is not int
                or not 0 <= version <= 2**53 - 1
                or type(data["exp"]) is not int
            ):
                raise ValueError("Invalid actor")
            name = data.get("name") or data.get("preferred_username") or data.get("email") or sub
            return Actor(sub, role, name[:150] if isinstance(name, str) else sub, points)
        except (jwt.PyJWTError, KeyError, ValueError, TypeError):
            raise HTTPException(401, "Danh tính không hợp lệ") from None
