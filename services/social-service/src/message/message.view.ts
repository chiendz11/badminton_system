import type { MessageDoc } from "../persistence/schemas";

export interface MessageView {
  id: string;
  conversationId: string;
  senderUserId: string;
  clientMessageId: string;
  content: string;
  createdAt: string;
}

export function toMessageView(doc: MessageDoc): MessageView {
  return {
    id: doc.id,
    conversationId: doc.conversationId,
    senderUserId: doc.senderUserId,
    clientMessageId: doc.clientMessageId,
    content: doc.content,
    createdAt: doc.createdAt.toISOString(),
  };
}
