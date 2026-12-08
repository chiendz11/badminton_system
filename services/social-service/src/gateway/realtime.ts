import { Injectable } from "@nestjs/common";
import type { Namespace } from "socket.io";
import { toMessageView } from "../message/message.view";
import type { ConversationDoc, MessageDoc } from "../persistence/schemas";

/** Port the domain services use to push realtime events. */
export const REALTIME = Symbol("REALTIME");
export interface RealtimeNotifier {
  /** To the room and to every member's user room, so conversation lists and unread badges update. */
  newMessage(message: MessageDoc, participants: readonly string[]): void;
  readReceipt(conversationId: string, participants: readonly string[], userId: string, messageId: string): void;
  conversationUpdated(conversation: Pick<ConversationDoc, "id" | "participants" | "writeAllowed">): void;
}

export const roomOf = (conversationId: string) => `conversation:${conversationId}`;
export const userRoom = (userId: string) => `user:${userId}`;

/**
 * Fan-out over the /social namespace. Single replica for now; a Redis adapter on the namespace is
 * the scale-out path (out of scope for M5). No-op until the gateway attaches the namespace.
 */
@Injectable()
export class RealtimeHub implements RealtimeNotifier {
  private namespace?: Namespace;

  attach(namespace: Namespace | undefined) {
    this.namespace = namespace;
  }

  newMessage(message: MessageDoc, participants: readonly string[]) {
    // A socket in several of these rooms still receives the event once.
    this.namespace
      ?.to([roomOf(message.conversationId), ...participants.map(userRoom)])
      .emit("newMessage", toMessageView(message));
  }

  readReceipt(conversationId: string, participants: readonly string[], userId: string, messageId: string) {
    this.namespace
      ?.to([roomOf(conversationId), ...participants.map(userRoom)])
      .emit("readReceipt", { conversationId, userId, messageId });
  }

  conversationUpdated(conversation: Pick<ConversationDoc, "id" | "participants" | "writeAllowed">) {
    this.namespace
      ?.to(conversation.participants.map(userRoom))
      .emit("conversationUpdated", { conversationId: conversation.id, writeAllowed: conversation.writeAllowed });
  }
}
