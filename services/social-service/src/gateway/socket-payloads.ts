import { isUuid } from "../events/envelope";
import { CLIENT_MESSAGE_ID, isValidMessageContent } from "../message/message.dto";

export type ClientEventName = "joinConversation" | "leaveConversation" | "sendMessage" | "markRead";

export type ClientEvent =
  | { event: "joinConversation"; payload: { conversationId: string } }
  | { event: "leaveConversation"; payload: { conversationId: string } }
  | { event: "sendMessage"; payload: { conversationId: string; clientMessageId: string; content: string } }
  | { event: "markRead"; payload: { conversationId: string; messageId: string } };

const KEYS: Record<ClientEventName, string[]> = {
  joinConversation: ["conversationId"],
  leaveConversation: ["conversationId"],
  sendMessage: ["conversationId", "clientMessageId", "content"],
  markRead: ["conversationId", "messageId"],
};

/**
 * Validates a client→server payload against contracts/sockets/social-event.schema.json
 * (required fields, formats, additionalProperties:false). Sender ids in payloads are rejected.
 */
export function parseClientEvent(event: ClientEventName, raw: unknown): ClientEvent | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const payload = raw as Record<string, unknown>;
  const keys = Object.keys(payload);
  const expected = KEYS[event];
  if (keys.length !== expected.length || !expected.every((key) => keys.includes(key))) return undefined;
  if (!isUuid(payload.conversationId)) return undefined;
  switch (event) {
    case "joinConversation":
    case "leaveConversation":
      return { event, payload: { conversationId: payload.conversationId } };
    case "sendMessage":
      if (
        typeof payload.clientMessageId !== "string" ||
        !CLIENT_MESSAGE_ID.test(payload.clientMessageId) ||
        !isValidMessageContent(payload.content)
      )
        return undefined;
      return {
        event,
        payload: {
          conversationId: payload.conversationId,
          clientMessageId: payload.clientMessageId,
          content: payload.content,
        },
      };
    case "markRead":
      if (!isUuid(payload.messageId)) return undefined;
      return { event, payload: { conversationId: payload.conversationId, messageId: payload.messageId } };
  }
}
