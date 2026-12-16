import asyncio
import json

import httpx
from pydantic import SecretStr
from sqlalchemy import select

from app.config import Settings
from app.db.models import Conversation
from app.providers import LLMResponder, NoopResponder
from app.response_composer import verify_llm_reply
from app.schemas import ConversationResponse, initial_state
from tests.conftest import CENTER, COURT, config, create, send


def _sample_state():
    return {
        **initial_state(),
        "constraints": {
            **initial_state()["constraints"],
            "date": "2030-01-08",
            "preferred_start": 1140,
            "duration_minutes": 120,
            "max_total_price_vnd": 200000,
            "area": "Cầu Giấy",
            "locked_fields": ["max_total_price_vnd"],
        },
        "options": [
            {
                "option_id": "opt-secret-1",
                "search_id": "search-1",
                "center_id": CENTER,
                "center_name": "Sân Cầu Giấy",
                "court_id": COURT,
                "court_name": "Sân 1",
                "date": "2030-01-08",
                "start": "2030-01-08T19:00:00+07:00",
                "end": "2030-01-08T21:00:00+07:00",
                "slots": [1140, 1200],
                "total_price_vnd": 180000,
            }
        ],
        "pending_negotiation": {
            "search_id": "search-1",
            "constraints_version": 1,
            "proposal_ids": ["prop-secret-1"],
            "expires_at": "2030-01-08T18:00:00+07:00",
            "question": "Gợi ý đổi giờ",
            "proposals": [
                {
                    "proposal_id": "prop-secret-1",
                    "search_id": "search-1",
                    "center_id": CENTER,
                    "center_name": "Sân Cầu Giấy",
                    "court_id": COURT,
                    "court_name": "Sân 2",
                    "date": "2030-01-08",
                    "start": "2030-01-08T20:00:00+07:00",
                    "end": "2030-01-08T22:00:00+07:00",
                    "slots": [1200, 1260],
                    "total_price_vnd": 220000,
                    "constraints_version": 1,
                    "verified_at": "2030-01-07T00:00:00+07:00",
                    "expires_at": "2030-01-08T18:00:00+07:00",
                    "violations": [
                        {
                            "field": "max_total_price_vnd",
                            "requested": 200000,
                            "actual": 220000,
                            "delta": 20000,
                            "relative_delta": 0.1,
                            "severity": "within_near_miss_threshold",
                            "negotiable": True,
                        }
                    ],
                    "suggested_changes": [{"field": "max_total_price_vnd", "value": 220000}],
                    "score": 0.2,
                    "requires_constraint_change": True,
                }
            ],
        },
    }


def test_verify_llm_reply_accepts_grounded_paraphrase_and_blocks_hallucinations():
    state = _sample_state()
    fallback = (
        "Mình tìm thấy Sân 1 tại Sân Cầu Giấy từ 19:00–21:00 với tổng giá 180,000đ. "
        "Bạn chọn một phương án để xác nhận nhé."
    )

    ok, reason = verify_llm_reply(
        "Hiện có Sân 1 ở Sân Cầu Giấy trống lúc 19:00–21:00, tổng phí 180.000đ. Bạn muốn chọn phương án này không?",
        fallback,
        "SEARCH_RESULTS",
        state,
    )
    assert ok and reason == "ok"

    for action in ("ALTERNATIVES_PROPOSED", "CONFIRM_BOOKING"):
        ok, reason = verify_llm_reply(
            "Chúc mừng! Mình đã đặt sân thành công Sân 1 lúc 19:00–21:00 giá 180,000đ.",
            fallback,
            action,
            state,
        )
        assert not ok and reason == "booking_hallucination"

    ok, reason = verify_llm_reply(
        "Mình đã đặt sân thành công Sân 1 lúc 19:00–21:00 giá 180,000đ.",
        fallback,
        "BOOKED",
        state,
    )
    assert ok and reason == "ok"

    ok, reason = verify_llm_reply(
        "Yêu cầu của bạn đã hủy thành công cho khung giờ 19:00–21:00.",
        fallback,
        "REPLY",
        state,
    )
    assert not ok and reason == "cancellation_hallucination"

    ok, reason = verify_llm_reply(
        "Mình thấy Sân 1 lúc 19:00–21:00 giá chỉ 95,000đ rất hợp lý.",
        fallback,
        "SEARCH_RESULTS",
        state,
    )
    assert not ok and reason == "ungrounded_price"

    ok, reason = verify_llm_reply(
        "Mình thấy Sân 1 lúc 16:30–18:30 giá 180,000đ rất hợp lý.",
        fallback,
        "SEARCH_RESULTS",
        state,
    )
    assert not ok and reason == "ungrounded_time"

    for leaked in ("confirmation_id=abc-123", "option_id: opt-1", "BookingTools.create_booking"):
        ok, reason = verify_llm_reply(
            f"Bạn chọn Sân 1 lúc 19:00–21:00 ({leaked}).",
            fallback,
            "CONFIRM_BOOKING",
            state,
        )
        assert not ok and reason == "internal_leak"

    assert verify_llm_reply("Quá ngắn", fallback, "REPLY", state) == (False, "too_short")
    assert verify_llm_reply("a" * 1201, fallback, "REPLY", state) == (False, "too_long")


async def test_llm_responder_compose_builds_whitelisted_policy_prompt(monkeypatch):
    from langchain_openai import ChatOpenAI

    seen = []

    def transport(request):
        seen.append(json.loads(request.content))
        return httpx.Response(
            200,
            json={
                "id": "chat-responder",
                "object": "chat.completion",
                "created": 1,
                "model": "test-model",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {
                            "role": "assistant",
                            "content": "Hiện Sân 1 tại Sân Cầu Giấy còn trống 19:00–21:00 giá 180,000đ.",
                        },
                    }
                ],
                "usage": {"prompt_tokens": 30, "completion_tokens": 12, "total_tokens": 42},
            },
        )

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
        responder = LLMResponder(c)
        state = {
            **_sample_state(),
            "private_token": "must-not-leak",
            "confirmation_id": "conf-secret-1",
            "search_result": {
                "diagnostics": {
                    "candidate_count": 4,
                    "rejected_count": 2,
                    "dominant_violations": ["max_total_price_vnd"],
                    "violation_counts": {"max_total_price_vnd": 2},
                }
            },
        }
        recent_turns = [{"user": f"U{i}-" + ("z" * 350), "assistant": f"A{i}"} for i in range(5)]
        reply = await responder.compose(
            "SEARCH_RESULTS",
            "Mình tìm thấy Sân 1 19:00–21:00, 180,000đ.",
            state,
            recent_turns=recent_turns,
        )

    assert "180,000đ" in reply and responder.usage["input_tokens"] == 30
    payload = json.dumps(seen)
    assert "must-not-leak" not in payload
    assert "conf-secret-1" not in payload
    assert "opt-secret-1" not in payload
    assert "U0-" not in payload and "U2-" in payload


async def test_workflow_respond_llm_verified_fallback_timeout_and_flag(env):
    conversation = await create(env)
    calls = []

    class ValidMockResponder:
        def __init__(self):
            self.usage = {"input_tokens": 11, "output_tokens": 7}

        async def compose(self, next_action, fallback_reply, state, recent_turns=None):
            calls.append(next_action)
            return (
                "Gợi ý gần nhất cho bạn: Sân 1 tại Sân Cầu Giấy trống 19:00–21:00, "
                "tổng 160,000đ. Bạn chọn nếu thấy hợp lý nhé!"
            )

    env["config"].enable_llm_responder = True
    env["service"].responder_factory = ValidMockResponder
    res = await send(env, conversation, "Mai lúc 19:00 chơi 2 tiếng, dưới 200k, gần Cầu Giấy")
    ConversationResponse.model_validate(res)
    assert calls == ["SEARCH_RESULTS"]
    assert res["assistant_message"].startswith("Gợi ý gần nhất cho bạn: Sân 1")
    traces = await env["store"].traces(conversation, type("Actor", (), {"user_id": "customer"})())
    response_trace = [t for t in traces["traces"] if t["node"] == "RESPONSE"][-1]
    assert response_trace["responder_mode"] == "llm_verified"
    async with env["store"].locked(conversation) as session:
        row = await session.scalar(select(Conversation).where(Conversation.id == conversation))
        assert row.state["schema_version"] == 3

    class UnsafeMockResponder:
        async def compose(self, next_action, fallback_reply, state, recent_turns=None):
            return "Mình đã đặt sân thành công giúp bạn rồi nhé, tổng 99,000đ!"

    conv_unsafe = await create(env)
    env["service"].responder_factory = UnsafeMockResponder
    unsafe_res = await send(env, conv_unsafe, "Mai lúc 19:00 chơi 2 tiếng, dưới 200k, gần Cầu Giấy")
    assert unsafe_res["action"] == "SEARCH_RESULTS"
    assert "Bạn chọn một phương án để xem xác nhận cuối." in unsafe_res["assistant_message"]
    traces_unsafe = await env["store"].traces(
        conv_unsafe, type("Actor", (), {"user_id": "customer"})()
    )
    last_unsafe_trace = [t for t in traces_unsafe["traces"] if t["node"] == "RESPONSE"][-1]
    assert last_unsafe_trace["responder_mode"] == "fallback"
    assert last_unsafe_trace["fallback_reason"] == "booking_hallucination"

    class SlowMockResponder:
        async def compose(self, next_action, fallback_reply, state, recent_turns=None):
            await asyncio.sleep(0.5)
            return "Quá hạn nên không được dùng"

    conv_timeout = await create(env)
    env["config"].llm_responder_timeout_seconds = 0.05
    env["service"].responder_factory = SlowMockResponder
    timeout_res = await send(
        env, conv_timeout, "Mai lúc 19:00 chơi 2 tiếng, dưới 200k, gần Cầu Giấy"
    )
    assert "Bạn chọn một phương án để xem xác nhận cuối." in timeout_res["assistant_message"]
    traces_timeout = await env["store"].traces(
        conv_timeout, type("Actor", (), {"user_id": "customer"})()
    )
    last_timeout_trace = [t for t in traces_timeout["traces"] if t["node"] == "RESPONSE"][-1]
    assert last_timeout_trace["responder_mode"] == "fallback"
    assert last_timeout_trace["fallback_reason"] == "timeout"

    sensitive_calls = []

    class TrackingResponder:
        async def compose(self, next_action, fallback_reply, state, recent_turns=None):
            sensitive_calls.append(next_action)
            return fallback_reply

    conv_failed = await create(env)
    env["config"].llm_responder_timeout_seconds = 5.0
    env["service"].responder_factory = TrackingResponder
    env["core"].fail_calendar = True
    failed_res = await send(env, conv_failed, "Mai lúc 19:00 chơi 2 tiếng, dưới 200k, gần Cầu Giấy")
    assert failed_res["action"] == "SEARCH_FAILED"
    assert sensitive_calls == []
    env["core"].fail_calendar = False

    conv_disabled = await create(env)
    env["config"].enable_llm_responder = False
    await send(env, conv_disabled, "Mai lúc 19:00 chơi 2 tiếng, dưới 200k, gần Cầu Giấy")
    assert sensitive_calls == []


def test_settings_responder_flag_reads_env_and_defaults_false(monkeypatch):
    default_cfg = Settings(
        _env_file=None,
        app_env="test",
        ai_provider="fake",
        ai_offline=True,
    )
    assert default_cfg.enable_llm_responder is False
    assert isinstance(NoopResponder(), object)

    monkeypatch.setenv("AI_ENABLE_LLM_RESPONDER", "true")
    monkeypatch.setenv("AI_LLM_RESPONDER_TIMEOUT_SECONDS", "3.5")
    enabled_cfg = Settings(
        _env_file=None,
        app_env="test",
        ai_provider="fake",
        ai_offline=True,
    )
    assert enabled_cfg.enable_llm_responder is True
    assert enabled_cfg.llm_responder_timeout_seconds == 3.5
