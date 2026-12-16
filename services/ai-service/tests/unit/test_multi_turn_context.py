import json

import httpx
from pydantic import SecretStr
from sqlalchemy import select

from app.db.models import Conversation
from app.providers import FakeParser, LLMParser
from app.schemas import Change, ParsedMessage, initial_state
from tests.conftest import NOW, config, create, send


async def test_llm_parser_includes_bounded_recent_turns_and_whitelisted_options(monkeypatch):
    from langchain_openai import ChatOpenAI

    seen = []

    def transport(request):
        seen.append(json.loads(request.content))
        return httpx.Response(
            200,
            json={
                "id": "chat-multi-turn",
                "object": "chat.completion",
                "created": 1,
                "model": "test-model",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "tool_calls",
                        "message": {
                            "role": "assistant",
                            "content": None,
                            "tool_calls": [
                                {
                                    "id": "call-select-2",
                                    "type": "function",
                                    "function": {
                                        "name": "ParsedMessage",
                                        "arguments": json.dumps(
                                            {"intent": "select", "option_number": 2}
                                        ),
                                    },
                                }
                            ],
                        },
                    }
                ],
                "usage": {"prompt_tokens": 25, "completion_tokens": 8, "total_tokens": 33},
            },
        )

    long_marker = lambda idx: f"TURN-{idx}-" + ("x" * 340) + f"-END-{idx}"  # noqa: E731
    recent_turns = [
        {"user": long_marker(i), "assistant": f"REPLY-{i}-" + ("y" * 340) + f"-DONE-{i}"}
        for i in range(1, 6)
    ]
    state = {
        **initial_state(),
        "private_token": "secret-must-not-leak",
        "options": [
            {
                "option_id": "opt-1",
                "search_id": "search-1",
                "center_id": "c-1",
                "court_id": "ct-1",
                "date": "2030-01-08",
                "court_name": "Sân 1",
                "center_name": "Trung tâm A",
                "start": "2030-01-08T19:00:00+07:00",
                "end": "2030-01-08T21:00:00+07:00",
                "slots": [1140, 1200],
                "total_price_vnd": 180000,
            },
            {
                "option_id": "opt-2",
                "search_id": "search-1",
                "center_id": "c-2",
                "court_id": "ct-2",
                "date": "2030-01-08",
                "court_name": "Sân 2",
                "center_name": "Trung tâm B",
                "start": "2030-01-08T19:00:00+07:00",
                "end": "2030-01-08T21:00:00+07:00",
                "slots": [1140, 1200],
                "total_price_vnd": 150000,
            },
        ],
    }

    async with httpx.AsyncClient(transport=httpx.MockTransport(transport)) as client:
        monkeypatch.setattr(
            "langchain_openai.ChatOpenAI",
            lambda **kwargs: ChatOpenAI(**kwargs, http_async_client=client),
        )
        c = config("sqlite+aiosqlite://")
        c.llm_model, c.llm_base_url, c.llm_api_key = (
            "test-model",
            "http://model-fixture/v1",
            SecretStr("fixture-key"),
        )
        parsed = await LLMParser(c).parse(
            "chọn phương án 2 cái rẻ hơn", state, NOW, recent_turns=recent_turns
        )

    assert parsed.intent == "select" and parsed.option_number == 2
    system_prompt = seen[0]["messages"][0]["content"]
    human_message = seen[0]["messages"][1]["content"]
    assert human_message == "chọn phương án 2 cái rẻ hơn"
    assert "secret-must-not-leak" not in json.dumps(seen)
    assert "opt-1" not in system_prompt and "opt-2" not in system_prompt
    assert "Sân 2" in system_prompt and "150000" in system_prompt
    assert "TURN-1-" not in system_prompt and "TURN-2-" not in system_prompt
    for idx in (3, 4, 5):
        assert f"TURN-{idx}-" in system_prompt
        assert f"-END-{idx}" not in system_prompt
        assert f"REPLY-{idx}-" in system_prompt
        assert f"-DONE-{idx}" not in system_prompt
    assert "KHÔNG tự sao chép ràng buộc cũ thành changes" in system_prompt


async def test_service_passes_max_3_truncated_completed_turns_without_bloating_db_state(env):
    recorded = []
    fake = FakeParser()

    class SpyParser:
        async def parse(self, text, state, now, recent_turns=None):
            recorded.append({"text": text, "recent_turns": list(recent_turns or [])})
            return await fake.parse(text, state, now, recent_turns=recent_turns)

    env["service"].parser_factory = SpyParser
    conversation = await create(env)

    turn1_text = "Chơi 2 tiếng gần Cầu Giấy vào " + ("ghi chú " * 50)
    await send(env, conversation, turn1_text)
    await send(env, conversation, "Mai lúc 19:00")
    await send(env, conversation, "Dưới 200k")
    await send(env, conversation, "Sau 19:00")
    await send(env, conversation, "Đổi sang 20:00")

    assert len(recorded) == 5
    assert recorded[0]["recent_turns"] == []
    assert len(recorded[1]["recent_turns"]) == 1
    assert len(recorded[1]["recent_turns"][0]["user"]) == 300
    assert len(recorded[3]["recent_turns"]) == 3
    assert [t["user"] for t in recorded[4]["recent_turns"]] == [
        "Mai lúc 19:00",
        "Dưới 200k",
        "Sau 19:00",
    ]
    assert all(
        len(item["user"]) <= 300 and len(item["assistant"]) <= 300
        for item in recorded[4]["recent_turns"]
    )
    assert turn1_text[:300] not in [t["user"] for t in recorded[4]["recent_turns"]]

    async with env["store"].locked(conversation) as session:
        row = await session.scalar(select(Conversation).where(Conversation.id == conversation))
        assert row.state["schema_version"] == 3
        assert "recent_turns" not in row.state


async def test_evidence_guard_rejects_changes_fabricated_from_previous_turns(env):
    fake = FakeParser()

    class HallucinatingParser:
        async def parse(self, text, state, now, recent_turns=None):
            if recent_turns and "Cầu Giấy" in recent_turns[0]["user"]:
                return ParsedMessage(
                    intent="search",
                    changes=[
                        Change(field="preferred_start", value=1200, evidence="20:00"),
                        Change(field="area", value="Cầu Giấy", evidence="Cầu Giấy"),
                    ],
                )
            return await fake.parse(text, state, now, recent_turns=recent_turns)

    env["service"].parser_factory = HallucinatingParser
    conversation = await create(env)
    await send(env, conversation, "Mai lúc 19:00 chơi 2 tiếng, gần Cầu Giấy")
    before = (await env["store"].read(conversation, type("Actor", (), {"user_id": "customer"})()))[
        "state"
    ]["constraints"]

    blocked = await send(env, conversation, "Đổi sang 20:00")
    after = (await env["store"].read(conversation, type("Actor", (), {"user_id": "customer"})()))[
        "state"
    ]["constraints"]

    assert blocked["action"] == "ASK_CLARIFICATION"
    assert "bằng chứng" in blocked["assistant_message"]
    assert after == before
