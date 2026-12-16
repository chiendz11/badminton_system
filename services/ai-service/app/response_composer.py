"""Grounded Vietnamese templates and deterministic Output Critic. No extra LLM authority."""

import re

from app.domain import normalized

CONSTRAINT_LABELS = {
    "date": "ngày chơi",
    "preferred_start": "khung giờ mong muốn",
    "earliest_start": "giờ bắt đầu sớm nhất",
    "latest_start": "giờ bắt đầu chậm nhất",
    "max_total_price_vnd": "ngân sách tối đa",
    "area": "khu vực",
    "duration_minutes": "thời lượng chơi",
}

VIOLATION_REASONS = {
    "date": "không khớp ngày chơi",
    "preferred_start": "lệch khung giờ mong muốn",
    "earliest_start": "sớm hơn giờ bắt đầu sớm nhất",
    "latest_start": "muộn hơn giờ bắt đầu chậm nhất",
    "max_total_price_vnd": "vượt ngân sách tối đa",
    "area": "ngoài khu vực yêu cầu",
    "duration_minutes": "không đủ thời lượng liên tiếp",
}

ASK_CHANGE = "Trong phạm vi đã kiểm tra chưa có phương án phù hợp hoặc đủ gần. Bạn muốn đổi giờ, ngày, ngân sách hoặc khu vực? Mình chưa tự nới điều kiện."


def field_label(field: str) -> str:
    return CONSTRAINT_LABELS.get(field, field)


def _extract_diagnostics(diagnostics):
    if diagnostics is None:
        return None
    if isinstance(diagnostics, dict):
        candidate_count = diagnostics.get("candidate_count", 0)
        dominant = list(diagnostics.get("dominant_violations") or [])
        counts = dict(diagnostics.get("violation_counts") or {})
    else:
        candidate_count = getattr(diagnostics, "candidate_count", 0)
        dominant = list(getattr(diagnostics, "dominant_violations", []) or [])
        counts = dict(getattr(diagnostics, "violation_counts", {}) or {})
    return candidate_count, dominant, counts


def _locked_fields(constraints) -> list[str]:
    if constraints is None:
        return []
    if isinstance(constraints, dict):
        return list(constraints.get("locked_fields") or [])
    return list(getattr(constraints, "locked_fields", []) or [])


def _ordered_violated_fields(
    dominant_violations: list[str], violation_counts: dict[str, int]
) -> list[str]:
    if dominant_violations:
        return list(dict.fromkeys(dominant_violations))
    positive = [(field, count) for field, count in violation_counts.items() if count > 0]
    positive.sort(key=lambda item: (-item[1], item[0]))
    return [field for field, _ in positive]


def diagnostics_summary(diagnostics, constraints=None) -> str:
    extracted = _extract_diagnostics(diagnostics)
    if extracted is None:
        return ""
    candidate_count, dominant, counts = extracted
    if candidate_count == 0:
        return "Trong phạm vi và ngày đã kiểm tra, chưa có khung giờ trống nào còn khả dụng."
    fields = _ordered_violated_fields(dominant, counts)
    if fields:
        details = []
        for field in fields:
            reason = VIOLATION_REASONS.get(field, field_label(field))
            count = counts.get(field)
            details.append(f"{reason} ({count} phương án)" if count else reason)
        text = (
            f"Đã kiểm tra {candidate_count} khung giờ trống nhưng đều không khớp do: "
            f"{', '.join(details)}."
        )
        locked_set = set(_locked_fields(constraints))
        locked = [field for field in fields if field in locked_set]
        if locked:
            locked_text = ", ".join(field_label(field) for field in locked)
            text += (
                f" Lưu ý: bạn đang khóa điều kiện {locked_text} nên mình không tự nới; "
                "nếu muốn thay đổi hãy nói rõ để mở/sửa."
            )
        return text
    return (
        f"Đã kiểm tra {candidate_count} khung giờ trống "
        "nhưng chưa có phương án khớp toàn bộ điều kiện."
    )


def violation_text(violation):
    if violation.field == "max_total_price_vnd":
        return f"cao hơn ngân sách {violation.delta:,}đ"
    if violation.field == "area":
        return f"ở khu vực lân cận được cấu hình: {violation.actual}"
    delta = violation.delta or 0
    return f"{'muộn' if delta > 0 else 'sớm'} hơn {abs(delta)} phút"


def alternatives_message(proposals, diagnostics=None, constraints=None):
    summary = diagnostics_summary(diagnostics, constraints)
    prefix = (
        summary
        if summary
        else "Trong phạm vi đã kiểm tra, chưa có sân đáp ứng tất cả điều kiện."
    )
    facts = []
    for index, proposal in enumerate(proposals, 1):
        facts.append(
            f"Đề xuất {index}: {proposal.court_name} tại {proposal.center_name}, "
            f"{proposal.start[11:16]}–{proposal.end[11:16]}, {proposal.total_price_vnd:,}đ; "
            f"{violation_text(proposal.violations[0])}."
        )
    return (
        f"{prefix} "
        + " ".join(facts)
        + " Bạn có muốn thay đổi điều kiện theo một đề xuất không? Đồng ý đổi điều kiện chưa phải đặt sân."
    )


def ask_change_message(diagnostics=None, constraints=None) -> str:
    extracted = _extract_diagnostics(diagnostics)
    if extracted is None:
        return ASK_CHANGE
    candidate_count, dominant, counts = extracted
    summary = diagnostics_summary(diagnostics, constraints)
    if candidate_count == 0:
        return (
            f"{summary} Bạn muốn đổi ngày chơi, thời lượng chơi hoặc khu vực khác không? "
            "Mình chưa tự nới điều kiện."
        )
    fields = _ordered_violated_fields(dominant, counts)
    if fields:
        locked_set = set(_locked_fields(constraints))
        unlocked = [field for field in fields if field not in locked_set]
        locked = [field for field in fields if field in locked_set]
        if unlocked:
            suggestion = (
                f"Bạn có muốn cân nhắc điều chỉnh "
                f"{', '.join(field_label(field) for field in unlocked)} không?"
            )
        else:
            suggestion = (
                f"Bạn có muốn mở khóa hoặc thay đổi "
                f"{', '.join(field_label(field) for field in locked)} (hoặc đổi ngày chơi) không?"
            )
        return f"{summary} {suggestion} Mình chưa tự nới điều kiện."
    return ASK_CHANGE


def _extract_times(text: str) -> set[str]:
    cleaned = re.sub(r"(?<=:\d{2})[+-]\d{2}:\d{2}", "", text)
    found: set[str] = set()
    for match in re.finditer(r"(?<![\d:])(\d{1,2}):(\d{2})(?!\d)", cleaned):
        hour, minute = int(match.group(1)), int(match.group(2))
        if 0 <= hour <= 23 and 0 <= minute <= 59:
            found.add(f"{hour:02d}:{match.group(2)}")
    return found


def _extract_prices(text: str) -> set[int]:
    found: set[int] = set()
    for match in re.finditer(
        r"(?<!\d)(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:đ|vnđ|vnd|đồng|dong)(?!\w)",
        text,
        re.IGNORECASE,
    ):
        found.add(int(re.sub(r"[.,]", "", match.group(1))))
    for match in re.finditer(
        r"(?<!\d)(\d+(?:[.,]\d+)?)\s*(?:k|nghin|ngan|nghìn|ngàn)(?!\w)",
        text,
        re.IGNORECASE,
    ):
        amount = float(match.group(1).replace(",", "."))
        found.add(round(amount * 1000))
    return found


def _minute_hhmm(minute: int) -> str:
    return f"{(minute // 60) % 24:02d}:{minute % 60:02d}"


def _allowed_facts(fallback_reply: str, state: dict) -> tuple[set[str], set[int]]:
    times = _extract_times(fallback_reply)
    prices = _extract_prices(fallback_reply)

    def collect_window(item: dict) -> None:
        for key in ("start", "end"):
            value = item.get(key)
            if isinstance(value, str):
                times.update(_extract_times(value))
        for minute in item.get("slots") or []:
            if isinstance(minute, int) and 0 <= minute < 1440:
                times.add(_minute_hhmm(minute))
                times.add(_minute_hhmm(minute + 60))
        for key in ("total_price_vnd", "totalPrice"):
            price = item.get(key)
            if isinstance(price, int) and not isinstance(price, bool):
                prices.add(price)

    for option in state.get("options") or []:
        if isinstance(option, dict):
            collect_window(option)
    for proposal in (state.get("pending_negotiation") or {}).get("proposals") or []:
        if isinstance(proposal, dict):
            collect_window(proposal)
            for violation in proposal.get("violations") or []:
                if isinstance(violation, dict) and violation.get("field") == "max_total_price_vnd":
                    for key in ("delta", "actual", "requested"):
                        val = violation.get(key)
                        if isinstance(val, int) and not isinstance(val, bool):
                            prices.add(abs(val))
    booking = state.get("booking")
    if isinstance(booking, dict):
        collect_window(booking)
        for sel in booking.get("selections") or []:
            if isinstance(sel, dict):
                collect_window(sel)
    return times, prices


_FORBIDDEN_LEAK_PATTERNS = (
    "select ",
    "bearer ",
    "proposal_id",
    "option_id",
    "confirmation_id",
    "userid",
    "bookingtools",
)

_BOOKING_HALLUCINATION_PHRASES = (
    "da dat thanh cong",
    "dat san thanh cong",
    "da xac nhan dat",
    "da giu cho thanh cong",
)


def verify_llm_reply(
    candidate_reply: str, fallback_reply: str, next_action: str, state: dict
) -> tuple[bool, str]:
    """Deterministic LLM-Modulo Output Critic protecting transaction state and numeric facts."""
    if not isinstance(candidate_reply, str):
        return False, "invalid_type"
    text = candidate_reply.strip()
    if len(text) < 10:
        return False, "too_short"
    if len(text) > 1200:
        return False, "too_long"

    lowered = text.lower()
    if any(token in lowered for token in _FORBIDDEN_LEAK_PATTERNS):
        return False, "internal_leak"

    norm = normalized(text)
    if next_action != "BOOKED" and any(
        phrase in norm for phrase in _BOOKING_HALLUCINATION_PHRASES
    ):
        return False, "booking_hallucination"
    if next_action != "BOOKING_CANCELLED" and "da huy thanh cong" in norm:
        return False, "cancellation_hallucination"

    allowed_times, allowed_prices = _allowed_facts(fallback_reply, state)
    if _extract_times(text) - allowed_times:
        return False, "ungrounded_time"
    if _extract_prices(text) - allowed_prices:
        return False, "ungrounded_price"

    return True, "ok"
