import asyncio

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException

from app.auth import JwtVerifier
from tests.conftest import TEST_JWKS, TEST_KID, config, token


def key_and_jwk(kid):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    jwk = jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key(), as_dict=True)
    return key, {**jwk, "kid": kid, "use": "sig", "alg": "RS256"}


async def test_rs256_only_with_trusted_keys():
    verifier = JwtVerifier(config("sqlite+aiosqlite://"))
    good = token()
    assert (await verifier.verify(good)).user_id == "customer"
    claims = jwt.decode(good, options={"verify_signature": False})
    public_modulus = TEST_JWKS["keys"][0]["n"]
    hmac = jwt.encode(claims, public_modulus, algorithm="HS256", headers={"kid": TEST_KID})
    unsigned = jwt.encode(claims, None, algorithm="none", headers={"kid": TEST_KID})
    foreign, _ = key_and_jwk(TEST_KID)
    for invalid in [hmac, unsigned, token(signing_key=foreign), token(auth_version=None)]:
        with pytest.raises(HTTPException) as error:
            await verifier.verify(invalid)
        assert error.value.status_code == 401


@pytest.mark.parametrize("audience", ["badminton-identity-api", "badminton-system"])
async def test_user_verifier_rejects_m2m_token(audience):
    verifier = JwtVerifier(config("sqlite+aiosqlite://"))
    with pytest.raises(HTTPException) as error:
        await verifier.verify(token(token_use="m2m", aud=audience))
    assert error.value.status_code == 401


async def test_cache_refreshes_unknown_kid_and_retires_old_keys():
    new_key, new_jwk = key_and_jwk("kid-new")
    settings = config("sqlite+aiosqlite://").model_copy(update={"identity_test_jwks": None})
    now, requests = 0, 0
    document = TEST_JWKS

    def handler(request):
        nonlocal requests
        requests += 1
        assert request.url.path == "/.well-known/jwks.json"
        return httpx.Response(200, json=document)

    verifier = JwtVerifier(settings, transport=httpx.MockTransport(handler), clock=lambda: now)
    new_token = token(signing_key=new_key, kid=new_jwk["kid"])
    old_token = token()
    await verifier.verify(old_token)
    with pytest.raises(HTTPException) as error:
        await verifier.verify(new_token)
    assert error.value.status_code == 401 and requests == 1

    now += 10
    document = {"keys": [*TEST_JWKS["keys"], new_jwk]}
    await asyncio.gather(verifier.verify(new_token), verifier.verify(new_token))
    await verifier.verify(old_token)
    assert requests == 2

    now += 300
    document = {"keys": [new_jwk]}
    with pytest.raises(HTTPException) as error:
        await verifier.verify(old_token)
    assert error.value.status_code == 401
    await verifier.verify(new_token)
    assert requests == 3


async def test_jwks_outage_fails_closed_and_retries_are_bounded():
    settings = config("sqlite+aiosqlite://").model_copy(update={"identity_test_jwks": None})
    calls = 0

    def handler(_request):
        nonlocal calls
        calls += 1
        return httpx.Response(503)

    verifier = JwtVerifier(settings, transport=httpx.MockTransport(handler))
    for _ in range(2):
        with pytest.raises(HTTPException) as error:
            await verifier.verify(token())
        assert error.value.status_code == 503
    assert calls == 1
