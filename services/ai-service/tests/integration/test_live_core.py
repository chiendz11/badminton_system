"""Live Core/real PostgreSQL tests. CI builds Core in an isolated Docker network.

For a local non-Docker run, provide all AI_LIVE_* variables for test-owned DBs and
migrate Core before starting it. Set AI_LIVE_IDENTITY_JWKS_URL and configure Core
with the same JWKS, IDENTITY_INTERNAL_URL, IDENTITY_TOKEN_URL and Booking Core's
M2M client credentials. The client needs identity:users:read for badminton-identity-api.
Supply the isolated issuer's test-only PEM key via AI_LIVE_JWT_PRIVATE_KEY (base64)
and its kid via AI_LIVE_JWT_KEY_ID. The Identity account endpoint must know the
UUIDs/roles in ACCOUNT_ROLES as active, verified accounts at DEFAULT_AUTH_VERSION.
Never point these tests at an application database.
"""

import asyncio
import json
import os
import time
from base64 import b64decode
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

import httpx
import psycopg
import pytest
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from pydantic import SecretStr

from app.config import Settings
from app.db.models import Base
from app.db.store import Store
from app.main import create_app
from app.providers import FakeParser
from app.service import ConversationService
from tests.conftest import DEFAULT_AUTH_VERSION, TEST_JWKS, TEST_KEY
from tests.conftest import token as sign_test_token

ROOT = Path(__file__).resolve().parents[4]
IDENTITY_STUB = Path(__file__).resolve().parents[1] / "fixtures" / "identity_stub.py"
M2M_SECRET = "isolated-ai-live-booking-core-test-only"
CUSTOMER = "00000000-0000-4000-8000-000000000001"
COMPETITOR_A = "00000000-0000-4000-8000-000000000002"
COMPETITOR_B = "00000000-0000-4000-8000-000000000003"
ASSISTANCE_CUSTOMER = "00000000-0000-4000-8000-000000000004"
MANAGER = "00000000-0000-4000-8000-000000000005"
ACCOUNT_ROLES = {
    CUSTOMER: "user",
    COMPETITOR_A: "user",
    COMPETITOR_B: "user",
    ASSISTANCE_CUSTOMER: "user",
    MANAGER: "center_manager",
}


@pytest.fixture(scope="module")
def live_urls():
    core = os.environ.get("AI_LIVE_CORE_URL")
    core_db = os.environ.get("AI_LIVE_CORE_DATABASE_URL")
    ai_db = os.environ.get("AI_LIVE_DATABASE_URL")
    jwks_url = os.environ.get("AI_LIVE_IDENTITY_JWKS_URL")
    key = os.environ.get("AI_LIVE_JWT_PRIVATE_KEY")
    kid = os.environ.get("AI_LIVE_JWT_KEY_ID")
    if any((core, core_db, ai_db, jwks_url, key, kid)):
        if (
            not core
            or not core_db
            or not ai_db
            or not jwks_url
            or not key
            or not kid
            or not urlparse(core_db).path.endswith("_test")
            or not urlparse(ai_db).path.endswith("_test")
        ):
            raise ValueError(
                "Set AI_LIVE_* URLs, test signing key and kid with test-owned *_test databases"
            )
        yield core, core_db, ai_db, jwks_url
        return
    import docker

    try:
        client = docker.from_env()
        client.ping()
    except docker.errors.DockerException:
        if os.environ.get("CI") == "true":
            pytest.fail("CI must run live Core/PostgreSQL integration; Docker is required")
        pytest.skip("Docker unavailable; use AI_LIVE_* with isolated test databases")
    from testcontainers.core.container import DockerContainer
    from testcontainers.core.network import Network
    from testcontainers.core.wait_strategies import LogMessageWaitStrategy
    from testcontainers.postgres import PostgresContainer

    with Network() as network:
        with (
            PostgresContainer(
                "postgres:16-alpine",
                username="booking",
                password="booking_test",
                dbname="booking_test",
            )
            .with_network(network)
            .with_network_aliases("core-db") as pg
        ):
            core_db = pg.get_connection_url().replace("postgresql+psycopg2://", "postgresql://")
            with PostgresContainer(
                "postgres:16-alpine", username="ai", password="ai_test", dbname="ai_test"
            ) as ai_pg:
                ai_db = ai_pg.get_connection_url().replace(
                    "postgresql+psycopg2://", "postgresql+psycopg://"
                )
                tag = "badminton-ai-live-core-test:local"
                client.images.build(
                    path=str(ROOT),
                    dockerfile="services/booking-core/Dockerfile",
                    target="build",
                    tag=tag,
                    rm=True,
                )
                stub_tag = "badminton-ai-live-identity-stub:local"
                client.images.build(
                    path=str(ROOT),
                    dockerfile="services/ai-service/Dockerfile",
                    tag=stub_tag,
                    rm=True,
                )
                service = (
                    DockerContainer(tag)
                    .with_network(network)
                    .with_exposed_ports(3000)
                    .with_env(
                        "DATABASE_URL",
                        "postgresql://booking:booking_test@core-db:5432/booking_test",
                    )
                    .with_env("IDENTITY_JWKS_URL", "http://identity-stub:8084/.well-known/jwks.json")
                    .with_env("IDENTITY_INTERNAL_URL", "http://identity-stub:8084")
                    .with_env("IDENTITY_TOKEN_URL", "http://identity-stub:8084/oauth/token")
                    .with_env("M2M_CLIENT_ID", "booking-core")
                    .with_env("M2M_CLIENT_SECRET", M2M_SECRET)
                    .with_env("METRICS_TOKEN", "test-monitor")
                    .with_env("NODE_ENV", "test")
                    .with_command(
                        "sh -c 'pnpm --filter @badminton/booking-core prisma:migrate:deploy && node services/booking-core/dist/main.js'"
                    )
                )
                identity = (
                    DockerContainer(stub_tag)
                    .with_network(network)
                    .with_network_aliases("identity-stub")
                    .with_exposed_ports(8084)
                    .with_env("IDENTITY_TEST_PUBLIC_JWKS", json.dumps(TEST_JWKS))
                    .with_env("M2M_CLIENT_SECRET", M2M_SECRET)
                    .with_env(
                        "IDENTITY_TEST_PRIVATE_KEY",
                        TEST_KEY.private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption()).decode(),
                    )
                    .with_env("IDENTITY_TEST_ACCOUNT_ROLES", json.dumps(ACCOUNT_ROLES))
                    .with_env("IDENTITY_TEST_AUTH_VERSION", str(DEFAULT_AUTH_VERSION))
                    .with_volume_mapping(str(IDENTITY_STUB), "/identity_stub.py", mode="ro")
                    .with_command("python /identity_stub.py")
                    .waiting_for(LogMessageWaitStrategy("Identity test stub ready"))
                )
                with identity, service:
                    jwks_url = (
                        f"http://{identity.get_container_host_ip()}:{identity.get_exposed_port(8084)}"
                        "/.well-known/jwks.json"
                    )
                    yield wait_for_core(service), core_db, ai_db, jwks_url


def wait_for_core(service):
    core = f"http://{service.get_container_host_ip()}:{service.get_exposed_port(3000)}"
    for _ in range(100):
        try:
            if httpx.get(core + "/health/ready", timeout=1).status_code == 200:
                return core
        except httpx.HTTPError:
            pass
        time.sleep(0.3)
    raise RuntimeError("Live Core never became ready")


@pytest.fixture
async def live(live_urls):
    core, core_db, ai_db, jwks_url = live_urls
    center, court = str(uuid4()), str(uuid4())
    with psycopg.connect(core_db, autocommit=True) as conn:
        conn.execute(
            'INSERT INTO "Center" (id,"managerId","managerAuthVersion",name,address,phone,'
            'facilities,"updatedAt") VALUES (%s,%s,%s,%s,%s,%s,%s,NOW())',
            (
                center,
                MANAGER,
                DEFAULT_AUTH_VERSION,
                "AA AI live " + center,
                "Cầu Giấy",
                "0901234567",
                [],
            ),
        )
        conn.execute(
            'INSERT INTO "Court" (id,"centerId",name) VALUES (%s,%s,%s)',
            (court, center, "Sân AI live"),
        )
        for day in ["WEEKDAY", "WEEKEND"]:
            conn.execute(
                'INSERT INTO "PricingBand" (id,"centerId","dayType","startMinute","endMinute","pricePerHour") VALUES (%s,%s,%s,300,1440,80000)',
                (str(uuid4()), center, day),
            )
    c = Settings(
        ai_database_url=ai_db,
        booking_core_url=core,
        identity_jwks_url=jwks_url,
        metrics_token=SecretStr("test-monitor"),
        ai_provider="fake",
        ai_offline=True,
    )
    store = Store(ai_db)
    # Tests create only AI tables in an isolated *_test DB; production uses committed Alembic migrations.
    async with store.engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with AsyncPostgresSaver.from_conn_string(c.checkpoint_url) as saver:
        await saver.setup()
        async with httpx.AsyncClient(base_url=core, timeout=5) as upstream:
            service = ConversationService(store, saver, FakeParser, upstream, c)
            async with httpx.AsyncClient(
                base_url="http://ai", transport=httpx.ASGITransport(app=create_app(service, c))
            ) as client:
                yield client, center, court, core_db, store, saver, service
    await store.engine.dispose()
    with psycopg.connect(core_db, autocommit=True) as conn:
        # Delete only the fixture centre and its records, never reset unrelated test data.
        ids = [
            row[0]
            for row in conn.execute('SELECT id FROM "Reservation" WHERE "centerId"=%s', (center,))
        ]
        if ids:
            conn.execute(
                'DELETE FROM "OutboxEvent" WHERE "aggregateId" IN (SELECT id FROM "Booking" WHERE "reservationId"=ANY(%s))',
                (ids,),
            )
            conn.execute('DELETE FROM "Booking" WHERE "reservationId"=ANY(%s)', (ids,))
            conn.execute('DELETE FROM "SlotAllocation" WHERE "reservationId"=ANY(%s)', (ids,))
            conn.execute('DELETE FROM "Reservation" WHERE id=ANY(%s)', (ids,))
        conn.execute('DELETE FROM "PricingBand" WHERE "centerId"=%s', (center,))
        conn.execute('DELETE FROM "Court" WHERE "centerId"=%s', (center,))
        conn.execute('DELETE FROM "Center" WHERE id=%s', (center,))


def token(*args, **kwargs):
    key = os.environ.get("AI_LIVE_JWT_PRIVATE_KEY")
    if key:
        kwargs.update(signing_key=b64decode(key, validate=True), kid=os.environ["AI_LIVE_JWT_KEY_ID"])
    return sign_test_token(*args, **kwargs)


async def pick(client, center, sub=CUSTOMER):
    headers = {"Authorization": "Bearer " + token(sub)}
    id = (await client.post("/api/conversations", headers=headers)).json()["conversation_id"]

    def body(text, **extra):
        return {"text": text, "client_message_id": str(uuid4()), **extra}

    result = (
        await client.post(
            "/api/conversations/" + id + "/messages",
            headers=headers,
            json=body("Mai lúc 19:00 chơi 2 tiếng, dưới 200k, gần Cầu Giấy"),
        )
    ).json()
    assert result["action"] == "SEARCH_RESULTS", result
    option = next(option for option in result["options"] if option["center_id"] == center)
    result = (
        await client.post(
            "/api/conversations/" + id + "/messages",
            headers=headers,
            json=body("Chọn sân", action="select", option_id=option["option_id"]),
        )
    ).json()
    return (
        id,
        headers,
        body("Xác nhận đặt sân", action="confirm", confirmation_id=result["confirmation_id"]),
    )


async def test_live_booking_commits_two_slots_and_pg_checkpoint(live):
    client, center, court, db, store, saver, service = live
    id, headers, body = await pick(client, center)
    result = (
        await client.post("/api/conversations/" + id + "/messages", headers=headers, json=body)
    ).json()
    assert result["booking"]["status"] == "CONFIRMED" and result["booking"]["selections"][0][
        "slots"
    ] == [1140, 1200]
    with psycopg.connect(db) as conn:
        assert (
            conn.execute(
                'SELECT count(*) FROM "SlotAllocation" WHERE "courtId"=%s', (court,)
            ).fetchone()[0]
            == 2
        )
        assert (
            conn.execute(
                'SELECT count(*) FROM "Booking" WHERE id=%s', (result["booking"]["id"],)
            ).fetchone()[0]
            == 1
        )
        assert (
            conn.execute(
                'SELECT count(*) FROM "OutboxEvent" WHERE "aggregateId"=%s',
                (result["booking"]["id"],),
            ).fetchone()[0]
            == 1
        )
    checkpoint = await saver.aget_tuple({"configurable": {"thread_id": id}})
    assert (
        checkpoint.checkpoint["channel_values"]["state"]["booking"]["id"] == result["booking"]["id"]
    )
    assert headers["Authorization"][7:] not in json.dumps(checkpoint.checkpoint["channel_values"])
    replay = (
        await client.post("/api/conversations/" + id + "/messages", headers=headers, json=body)
    ).json()
    assert replay["booking"]["id"] == result["booking"]["id"]


async def test_live_price_proposal_revalidates_before_any_core_write(live):
    client, center, _, db, *_ = live
    headers = {"Authorization": "Bearer " + token(CUSTOMER)}
    conversation = (await client.post("/api/conversations", headers=headers)).json()[
        "conversation_id"
    ]

    async def send(text, **extra):
        response = await client.post(
            f"/api/conversations/{conversation}/messages",
            headers=headers,
            json={"text": text, "client_message_id": str(uuid4()), **extra},
        )
        assert response.status_code == 200, response.text
        return response.json()

    result = await send("Mai lúc 19:00 chơi 2 tiếng, dưới 150k, gần Cầu Giấy")
    assert result["action"] == "ALTERNATIVES_PROPOSED"
    proposal = next(p for p in result["proposals"] if p["center_id"] == center)
    assert proposal["violations"][0]["field"] == "max_total_price_vnd"
    result = await send(
        "Đồng ý đổi ngân sách", action="accept_proposal", proposal_id=proposal["proposal_id"]
    )
    assert result["action"] == "SEARCH_RESULTS" and not result["requires_confirmation"]
    with psycopg.connect(db) as connection:
        assert (
            connection.execute(
                'SELECT count(*) FROM "Reservation" WHERE "centerId"=%s', (center,)
            ).fetchone()[0]
            == 0
        )
    selected = await send("Chọn sân", action="select", option_id=result["options"][0]["option_id"])
    booked = await send(
        "Xác nhận đặt sân", action="confirm", confirmation_id=selected["confirmation_id"]
    )
    assert booked["booking"]["status"] == "CONFIRMED"


async def test_two_chat_clients_compete_only_one_booking_commits(live):
    client, center, court, db, *_ = live
    a, b = await pick(client, center, COMPETITOR_A), await pick(client, center, COMPETITOR_B)
    results = await asyncio.gather(
        *[
            client.post("/api/conversations/" + id + "/messages", headers=h, json=body)
            for id, h, body in [a, b]
        ]
    )
    assert sorted(result.json()["action"] for result in results) == ["BOOKED", "SLOT_UNAVAILABLE"]
    with psycopg.connect(db) as conn:
        assert (
            conn.execute(
                'SELECT count(*) FROM "Booking" b JOIN "Reservation" r ON r.id=b."reservationId" WHERE r."centerId"=%s',
                (center,),
            ).fetchone()[0]
            == 1
        )
        assert (
            conn.execute(
                'SELECT count(*) FROM "SlotAllocation" WHERE "courtId"=%s', (court,)
            ).fetchone()[0]
            == 2
        )


async def test_postgres_lock_covers_independent_service_connection_pools(live):
    client, _, _, _, store, saver, service = live
    headers = {"Authorization": "Bearer " + token(CUSTOMER)}
    id = (await client.post("/api/conversations", headers=headers)).json()["conversation_id"]
    other_store = Store(service.config.ai_database_url)
    other_service = ConversationService(
        other_store, saver, FakeParser, service.core_http, service.config
    )
    try:
        async with store.locked(id):
            async with httpx.AsyncClient(
                base_url="http://ai",
                transport=httpx.ASGITransport(app=create_app(other_service, service.config)),
            ) as other:
                response = await other.post(
                    f"/api/conversations/{id}/messages",
                    headers=headers,
                    json={"text": "Mai chơi 2 tiếng", "client_message_id": str(uuid4())},
                )
                assert response.status_code == 409
    finally:
        await other_store.engine.dispose()


async def test_live_self_service_history_stats_centers_and_confirmed_cancellation(live):
    client, center, court, db, _, _, service = live
    conversation, headers, body = await pick(client, center, sub=ASSISTANCE_CUSTOMER)
    url = f"/api/conversations/{conversation}/messages"
    booked = (await client.post(url, headers=headers, json=body)).json()["booking"]

    async def message(text, **extra):
        result = await client.post(
            url,
            headers=headers,
            json={
                "text": text,
                "client_message_id": str(uuid4()),
                **extra,
            },
        )
        assert result.status_code == 200, result.text
        return result.json()

    history = await message("Xem lịch sắp tới")
    assert booked["id"] in [b["booking_id"] for b in history["assistance"]["bookings"]]
    stale = await service.core_http.get(
        "/api/v1/bookings/me",
        headers={
            "Authorization": "Bearer "
            + token(ASSISTANCE_CUSTOMER, auth_version=DEFAULT_AUTH_VERSION - 1),
        },
    )
    assert stale.status_code == 401, stale.text
    stats = await message("Thống kê ngày " + booked["date"])
    assert stats["assistance"]["statistics"]["confirmed"] >= 1
    centers = await message(f'Thông tin trung tâm "AA AI live {center}"')
    assert centers["assistance"]["centers"][0]["center_id"] == center
    preview = await message("Hủy booking " + booked["id"])
    assert preview["action"] == "CONFIRM_CANCELLATION"
    with psycopg.connect(db) as conn:
        assert (
            conn.execute(
                'SELECT count(*) FROM "SlotAllocation" WHERE "courtId"=%s', (court,)
            ).fetchone()[0]
            == 2
        )
    result = await message(
        "Xác nhận hủy booking",
        action="confirm_cancellation",
        cancellation_id=preview["assistance"]["cancellation"]["cancellation_id"],
    )
    assert result["action"] == "CANCELLATION_REFUSED"
    assert "Chợ Pass" in result["assistant_message"]
    with psycopg.connect(db) as conn:
        assert (
            conn.execute('SELECT status FROM "Booking" WHERE id=%s', (booked["id"],)).fetchone()[0]
            == "CONFIRMED"
        )
        assert (
            conn.execute(
                'SELECT count(*) FROM "SlotAllocation" WHERE "courtId"=%s', (court,)
            ).fetchone()[0]
            == 2
        )
