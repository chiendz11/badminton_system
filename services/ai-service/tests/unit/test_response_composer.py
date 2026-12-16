from datetime import timedelta
from uuid import uuid4

from app.response_composer import (
    ASK_CHANGE,
    alternatives_message,
    ask_change_message,
    diagnostics_summary,
    field_label,
)
from app.schemas import (
    ConstraintViolation,
    ConversationResponse,
    NearMissOption,
    SearchDiagnostics,
    SuggestedChange,
)
from tests.conftest import CENTER, COURT, NOW, create, send


def _near_miss_proposal(field="max_total_price_vnd", delta=20000):
    return NearMissOption(
        center_id=CENTER,
        center_name="Sân Cầu Giấy",
        court_id=COURT,
        court_name="Sân 1",
        date="2030-01-08",
        start="2030-01-08T19:00:00+07:00",
        end="2030-01-08T21:00:00+07:00",
        slots=[1140, 1200],
        total_price_vnd=220000,
        proposal_id=str(uuid4()),
        search_id=str(uuid4()),
        constraints_version=1,
        verified_at=NOW.isoformat(),
        expires_at=(NOW + timedelta(minutes=5)).isoformat(),
        violations=[
            ConstraintViolation(
                field=field,
                requested=200000 if field == "max_total_price_vnd" else 1140,
                actual=220000 if field == "max_total_price_vnd" else 1200,
                delta=delta,
                relative_delta=0.1 if field == "max_total_price_vnd" else None,
                severity="within_near_miss_threshold",
                negotiable=True,
            )
        ],
        suggested_changes=[
            SuggestedChange(field=field, value=220000 if field == "max_total_price_vnd" else 1200)
        ],
        score=0.2,
    )


def test_field_label_maps_all_constraint_fields():
    assert field_label("date") == "ngày chơi"
    assert field_label("preferred_start") == "khung giờ mong muốn"
    assert field_label("earliest_start") == "giờ bắt đầu sớm nhất"
    assert field_label("latest_start") == "giờ bắt đầu chậm nhất"
    assert field_label("max_total_price_vnd") == "ngân sách tối đa"
    assert field_label("area") == "khu vực"
    assert field_label("duration_minutes") == "thời lượng chơi"


def test_diagnostics_summary_reports_zero_candidates_counts_and_locked_fields():
    empty_diag = SearchDiagnostics(
        candidate_count=0,
        coverage="complete_within_queried_scope",
    )
    assert "chưa có khung giờ trống nào" in diagnostics_summary(empty_diag)

    violated_diag = SearchDiagnostics(
        candidate_count=12,
        rejected_count=12,
        dominant_violations=["max_total_price_vnd", "preferred_start"],
        violation_counts={"max_total_price_vnd": 8, "preferred_start": 4},
        coverage="complete_within_queried_scope",
    )
    summary = diagnostics_summary(violated_diag, {"locked_fields": ["max_total_price_vnd"]})
    assert "Đã kiểm tra 12 khung giờ trống" in summary
    assert "vượt ngân sách tối đa (8 phương án)" in summary
    assert "lệch khung giờ mong muốn (4 phương án)" in summary
    assert "khóa điều kiện ngân sách tối đa" in summary


def test_alternatives_and_ask_change_use_diagnostics_without_breaking_fallback():
    proposal = _near_miss_proposal()
    legacy = alternatives_message([proposal])
    assert "Đề xuất 1: Sân 1" in legacy
    assert "cao hơn ngân sách 20,000đ" in legacy
    assert "Đồng ý đổi điều kiện chưa phải đặt sân." in legacy

    diag = SearchDiagnostics(
        candidate_count=6,
        near_miss_count=1,
        rejected_count=5,
        dominant_violations=["max_total_price_vnd", "area"],
        violation_counts={"max_total_price_vnd": 4, "area": 2},
        coverage="complete_within_queried_scope",
    )
    rich = alternatives_message([proposal], diag, {"locked_fields": ["area"]})
    assert "Đã kiểm tra 6 khung giờ trống" in rich
    assert "vượt ngân sách tối đa (4 phương án)" in rich
    assert "ngoài khu vực yêu cầu (2 phương án)" in rich
    assert "khóa điều kiện khu vực" in rich
    assert "Đề xuất 1: Sân 1" in rich

    assert ask_change_message() == ASK_CHANGE

    no_near_miss_diag = SearchDiagnostics(
        candidate_count=5,
        rejected_count=5,
        dominant_violations=["max_total_price_vnd"],
        violation_counts={"max_total_price_vnd": 5},
        coverage="complete_within_queried_scope",
    )
    prompt_unlocked = ask_change_message(no_near_miss_diag, {"locked_fields": []})
    assert "vượt ngân sách tối đa (5 phương án)" in prompt_unlocked
    assert "ngân sách tối đa" in prompt_unlocked
    assert "Mình chưa tự nới điều kiện." in prompt_unlocked

    prompt_locked = ask_change_message(
        no_near_miss_diag, {"locked_fields": ["max_total_price_vnd"]}
    )
    assert "khóa điều kiện ngân sách tối đa" in prompt_locked
    assert "mở khóa hoặc thay đổi ngân sách tối đa" in prompt_locked


async def test_no_match_flows_emit_violation_driven_messages_and_valid_contract(env):
    env["core"].occupied.add(1140)
    conversation = await create(env)
    near_miss_res = await send(
        env, conversation, "Mai lúc 19:00 chơi 2 tiếng, dưới 200k, gần Cầu Giấy"
    )
    ConversationResponse.model_validate(near_miss_res)
    assert near_miss_res["action"] == "ALTERNATIVES_PROPOSED"
    assert "khung giờ trống" in near_miss_res["assistant_message"]
    assert "lệch khung giờ mong muốn" in near_miss_res["assistant_message"]
    assert "Đề xuất 1:" in near_miss_res["assistant_message"]

    proposal_id = near_miss_res["proposals"][0]["proposal_id"]
    rejected_res = await send(
        env, conversation, "Từ chối", action="reject_proposal", proposal_id=proposal_id
    )
    ConversationResponse.model_validate(rejected_res)
    assert rejected_res["action"] == "ASK_CONSTRAINT_CHANGE"
    assert "lệch khung giờ mong muốn" in rejected_res["assistant_message"]

    locked_conv = await create(env)
    locked_res = await send(env, locked_conv, "Mai chỉ 19:00 chơi 2 tiếng, dưới 100k")
    ConversationResponse.model_validate(locked_res)
    assert locked_res["action"] == "ASK_CONSTRAINT_CHANGE"
    assert "vượt ngân sách tối đa" in locked_res["assistant_message"]
    assert "lệch khung giờ mong muốn" in locked_res["assistant_message"]
    assert "khóa điều kiện khung giờ mong muốn" in locked_res["assistant_message"]
