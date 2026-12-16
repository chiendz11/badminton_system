import asyncio
import copy
import json
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select

from app.core_client import BookingCoreClient
from app.db.models import Trace, Turn
from app.providers import LLMResponder, NoopResponder
from app.schemas import MessageRequest, normalize_state
from app.tools import BookingTools
from app.workflow import Workflow


class ConversationService:
    def __init__(
        self,
        store,
        checkpointer,
        parser_factory,
        core_http,
        config,
        clock=None,
        responder_factory=None,
    ):
        self.store, self.checkpointer, self.parser_factory = store, checkpointer, parser_factory
        self.core_http, self.config = core_http, config
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self.responder_factory = responder_factory or (
            lambda: (
                LLMResponder(config)
                if getattr(config, "enable_llm_responder", False)
                and getattr(config, "ai_provider", "fake") != "fake"
                else NoopResponder()
            )
        )

    async def message(self, id, request, actor, token, request_id):
        async with self.store.locked(id) as session:
            conversation = await self.store.owned(session, id, actor)
            turn = await session.scalar(
                select(Turn).where(
                    Turn.conversation_id == id, Turn.client_id == request.client_message_id
                )
            )
            if (
                turn
                and MessageRequest.model_validate(turn.request).model_dump() != request.model_dump()
            ):
                raise HTTPException(409, "client_message_id đã dùng cho nội dung khác")
            if turn and turn.response:
                return turn.response
            if not turn:
                turn = Turn(
                    conversation_id=id,
                    client_id=request.client_message_id,
                    text=request.text,
                    request=request.model_dump(),
                )
                session.add(turn)
                await session.commit()
            core = BookingCoreClient(self.core_http, token, request_id)

            async def persist(state):
                conversation.state = copy.deepcopy(state)
                await session.commit()

            workflow = Workflow(
                self.parser_factory(),
                BookingTools(core, actor, self.config, self.clock(), clock=self.clock),
                self.config,
                self.clock(),
                persist,
                id,
                request_id,
                turn.id,
                responder=self.responder_factory(),
            )
            graph = workflow.graph(self.checkpointer)
            turn_state = normalize_state(conversation.state)
            if turn_state.get("pending_negotiation"):
                turn_state["negotiation_turns"] = min(
                    50, turn_state.get("negotiation_turns", 0) + 1
                )
            recent_rows = (
                await session.scalars(
                    select(Turn)
                    .where(
                        Turn.conversation_id == id,
                        Turn.id != turn.id,
                        Turn.response.is_not(None),
                    )
                    .order_by(Turn.created_at.desc(), Turn.id.desc())
                    .limit(3)
                )
            ).all()
            recent_turns = []
            for previous in reversed(recent_rows):
                user_text = (previous.text or "")[:300]
                assistant_text = ((previous.response or {}).get("assistant_message") or "")[:300]
                recent_turns.append({"user": user_text, "assistant": assistant_text})
            try:
                # Keep the entire turn below the gateway's 45-second upstream timeout.
                # A cancelled mutation retains its committed intent/key for explicit recovery.
                async with asyncio.timeout(40):
                    result = await graph.ainvoke(
                        {
                            "state": turn_state,
                            "message": request.model_dump(),
                            "recent_turns": recent_turns,
                            "parsed": {},
                            "changed": False,
                            "action": "respond",
                            "reply": "",
                            "traces": [],
                        },
                        {"configurable": {"thread_id": id}, "recursion_limit": 15},
                    )
            except TimeoutError:
                raise HTTPException(
                    504, "AI xử lý quá thời hạn; thử lại cùng client_message_id"
                ) from None
            state = result["state"]
            response = {
                "conversation_id": id,
                "assistant_message": result["reply"],
                "action": state["next_action"],
                "options": state["options"],
                "assistance": state.get("assistance"),
                "proposals": (state.get("pending_negotiation") or {}).get("proposals", []),
                "diagnostics": (state.get("search_result") or {}).get("diagnostics"),
                "search_metadata": (state.get("search_result") or {}).get("search_metadata"),
                "pending_negotiation": state.get("pending_negotiation"),
                "selected_option_id": state["selected_option_id"],
                "confirmation_id": state.get("confirmation_id"),
                "requires_confirmation": bool(
                    state.get("confirmation_id")
                    and not state.get("pending_booking")
                    and not state.get("booking")
                ),
                "booking": state.get("booking"),
                "plan_version": state["version"],
                "plan": state["plan"],
                "provider": self.config.ai_provider,
                "slot_minutes": 60,
            }
            conversation.state = copy.deepcopy(state)
            turn.response = response
            for entry in result["traces"]:
                session.add(
                    Trace(
                        conversation_id=id,
                        turn_id=turn.id,
                        plan_version=state["version"],
                        data=entry,
                    )
                )
            await session.commit()
            return response

    async def message_stream(self, id, request, actor, token, request_id):
        try:
            yield f"event: start\ndata: {json.dumps({'conversation_id': id, 'status': 'processing'})}\n\n"
            yield f"event: status\ndata: {json.dumps({'step': 'workflow', 'message': 'Đang xử lý yêu cầu...'}, ensure_ascii=False)}\n\n"
            response = await self.message(id, request, actor, token, request_id)
            reply = response.get("assistant_message", "")
            if reply:
                words = reply.split(" ")
                for i, word in enumerate(words):
                    chunk = word if i == len(words) - 1 else word + " "
                    yield f"event: token\ndata: {json.dumps({'delta': chunk}, ensure_ascii=False)}\n\n"
                    await asyncio.sleep(0.01)
            yield f"event: result\ndata: {json.dumps(response, ensure_ascii=False)}\n\n"
            yield "event: done\ndata: [DONE]\n\n"
        except HTTPException as exc:
            yield f"event: error\ndata: {json.dumps({'status': exc.status_code, 'detail': exc.detail}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"event: error\ndata: {json.dumps({'status': 500, 'detail': str(exc)}, ensure_ascii=False)}\n\n"
