import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { createAdapter } from "@socket.io/redis-adapter";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { createClient, type RedisClientType } from "redis";
import { Server, type Namespace, type Socket } from "socket.io";
import { socketAllowedOrigins } from "../common/config/environment";
import { ActorVerificationError, verifyAccessToken, type VerifiedActor } from "../common/auth/verify-actor";
import { AppError } from "../common/http/app-error";
import { Telemetry } from "../common/observability/telemetry";
import { MessageService } from "../message/message.service";
import { ConversationService } from "../conversation/conversation.service";
import { RealtimeHub, roomOf, userRoom } from "./realtime";
import { parseClientEvent, type ClientEventName } from "./socket-payloads";

export const SOCKET_NAMESPACE = "/social";
export const SOCKET_PATH = "/socket.io";

type SocialSocket = Socket & { data: { actor: VerifiedActor; expiryTimer?: NodeJS.Timeout } };


/** Allowlist check on the raw HTTP upgrade/polling request, before any Socket.IO state is created. */
export function originAllowed(origin: string | undefined, allowed: Set<string>): boolean {
  return typeof origin === "string" && allowed.has(origin);
}

/** Extracts the token from `handshake.auth.accessToken` only; tokens on the URL are refused. */
export function handshakeToken(handshake: { auth?: unknown; query?: Record<string, unknown> }): string | undefined {
  const query = handshake.query ?? {};
  if (["accessToken", "token", "access_token", "authorization"].some((key) => key in query)) return undefined;
  const token = (handshake.auth as { accessToken?: unknown } | undefined)?.accessToken;
  return typeof token === "string" && token.length > 0 && token.length <= 8192 ? token : undefined;
}

/**
 * Socket.IO server on namespace /social, path /socket.io, attached to the Nest HTTP server.
 * Every action re-checks membership in Mongo; joining a room is never trusted for writes.
 */
@Injectable()
export class SocialGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private io?: Server;
  private namespace?: Namespace;
  private redisClients?: { pub: RedisClientType; sub: RedisClientType };

  constructor(
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(ConversationService) private readonly conversations: ConversationService,
    @Inject(MessageService) private readonly messages: MessageService,
    @Inject(RealtimeHub) private readonly hub: RealtimeHub,
  ) {}

  onApplicationBootstrap() {
    const httpServer = this.adapterHost.httpAdapter?.getHttpServer() as HttpServer | undefined;
    if (!httpServer) return;
    const origins = socketAllowedOrigins();
    this.io = new Server(httpServer, {
      path: SOCKET_PATH,
      serveClient: false,
      maxHttpBufferSize: 64 * 1024,
      cors: { origin: [...origins], credentials: false },
      allowRequest: (req: IncomingMessage, callback) => {
        const ok = originAllowed(req.headers.origin, origins);
        if (!ok) this.telemetry.metrics.socketRejected.inc({ reason: "origin" });
        callback(ok ? null : "ORIGIN_NOT_ALLOWED", ok);
      },
    });
    // The default namespace is not part of the protocol.
    this.io.of("/").use((_socket, next) => next(new Error("NAMESPACE_NOT_FOUND")));
    this.namespace = this.io.of(SOCKET_NAMESPACE);
    this.namespace.use((socket, next) => void this.authenticate(socket as SocialSocket, next));
    this.hub.attach(this.namespace);
    this.namespace.on("connection", (socket) => this.onConnection(socket as SocialSocket));
    const redisUrl = process.env.REDIS_URL?.trim();
    if (redisUrl && process.env.SOCKET_IO_REDIS_ADAPTER_ENABLED !== "false") {
      void this.enableRedisAdapter(redisUrl);
    }
  }

  async enableRedisAdapter(
    redisUrl: string,
    factory: (opts: { url: string }) => RedisClientType = (opts) => createClient(opts) as RedisClientType,
  ): Promise<boolean> {
    if (!this.io) return false;
    const pub = factory({ url: redisUrl });
    const sub = pub.duplicate() as RedisClientType;
    pub.on("error", (err: unknown) => {
      this.telemetry.logger.warn({ err: String(err) }, "social.socket_redis_pub_error");
    });
    sub.on("error", (err: unknown) => {
      this.telemetry.logger.warn({ err: String(err) }, "social.socket_redis_sub_error");
    });
    try {
      await Promise.all([pub.connect(), sub.connect()]);
      this.io.adapter(createAdapter(pub, sub));
      this.redisClients = { pub, sub };
      this.telemetry.logger.info("social.socket_redis_adapter_enabled");
      return true;
    } catch (err) {
      this.telemetry.logger.warn({ err: String(err) }, "social.socket_redis_adapter_failed");
      await Promise.allSettled([pub.quit(), sub.quit()]);
      return false;
    }
  }

  async onModuleDestroy() {
    if (!this.io) return;
    this.hub.attach(undefined);
    this.io.disconnectSockets(true);
    // The HTTP server itself is closed by Nest; only the engine is shut down here.
    this.io.engine.close();
    this.io = undefined;
    if (this.redisClients) {
      const { pub, sub } = this.redisClients;
      this.redisClients = undefined;
      await Promise.allSettled([pub.quit(), sub.quit()]);
    }
  }

  private async authenticate(socket: SocialSocket, next: (error?: Error) => void) {
    const token = handshakeToken(socket.handshake);
    if (!token) {
      this.telemetry.metrics.socketRejected.inc({ reason: "missing_token" });
      return next(new Error("UNAUTHENTICATED"));
    }
    try {
      const actor = await verifyAccessToken(token);
      if (actor.expiresAt <= Date.now()) throw new ActorVerificationError(false);
      socket.data.actor = actor;
      next();
    } catch (error) {
      const unavailable = error instanceof ActorVerificationError && error.unavailable;
      this.telemetry.metrics.socketRejected.inc({ reason: unavailable ? "identity_unavailable" : "invalid_token" });
      next(new Error(unavailable ? "IDENTITY_UNAVAILABLE" : "UNAUTHENTICATED"));
    }
  }

  private onConnection(socket: SocialSocket) {
    const actor = socket.data.actor;
    this.telemetry.metrics.socketConnections.inc();
    void socket.join(userRoom(actor.userId));
    // Expired tokens lose the socket; the client must reconnect with a fresh token (re-authenticated).
    const delay = Math.max(0, Math.min(actor.expiresAt - Date.now(), 2_147_000_000));
    socket.data.expiryTimer = setTimeout(() => {
      this.emitError(socket, "TOKEN_EXPIRED", randomUUID());
      socket.disconnect(true);
    }, delay);
    socket.data.expiryTimer.unref();
    socket.on("disconnect", () => {
      clearTimeout(socket.data.expiryTimer);
      this.telemetry.metrics.socketConnections.dec();
    });
    for (const event of ["joinConversation", "leaveConversation", "sendMessage", "markRead"] as const)
      socket.on(event, (payload: unknown) => void this.dispatch(socket, event, payload));
  }

  private async dispatch(socket: SocialSocket, event: ClientEventName, raw: unknown) {
    const requestId = randomUUID();
    const actor = socket.data.actor;
    try {
      if (actor.expiresAt <= Date.now()) {
        this.emitError(socket, "TOKEN_EXPIRED", requestId);
        socket.disconnect(true);
        return;
      }
      const parsed = parseClientEvent(event, raw);
      if (!parsed) throw new AppError(400, "VALIDATION_FAILED", "invalid payload");
      switch (parsed.event) {
        case "joinConversation":
          await this.conversations.requireMember(actor.userId, parsed.payload.conversationId);
          await socket.join(roomOf(parsed.payload.conversationId));
          return;
        case "leaveConversation":
          await socket.leave(roomOf(parsed.payload.conversationId));
          return;
        case "sendMessage": {
          const { conversationId, clientMessageId, content } = parsed.payload;
          const { message } = await this.messages.send(actor.userId, conversationId, { clientMessageId, content }, requestId);
          socket.emit("messageAck", {
            messageId: message.id,
            clientMessageId: message.clientMessageId,
            conversationId: message.conversationId,
          });
          return;
        }
        case "markRead":
          await this.messages.markRead(actor.userId, parsed.payload.conversationId, parsed.payload.messageId);
          return;
      }
    } catch (error) {
      const code = error instanceof AppError ? error.code : "INTERNAL_ERROR";
      if (!(error instanceof AppError)) this.telemetry.logger.error({ err: error, requestId, event }, "socket.action_failed");
      else this.telemetry.metrics.socketRejected.inc({ reason: code });
      this.emitError(socket, code, requestId);
    }
  }

  private emitError(socket: Socket, code: string, requestId: string) {
    socket.emit("error", { code, requestId });
  }
}
