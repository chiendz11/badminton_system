import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { randomUUID } from "node:crypto";
import { createAdapter } from "@socket.io/redis-adapter";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import { createClient, type RedisClientType } from "redis";
import { Server, type Namespace, type Socket } from "socket.io";
import { SocketAuthError, type SocketActor, type SocketTokenVerifier } from "../common/auth/verify-actor";
import { Telemetry } from "../common/telemetry";
import { NOTIFICATION_CONFIG, type NotificationConfig } from "../config";
import { NOTIFICATION_READ_STATE, NotificationRealtime, userRoom } from "./notification-realtime";

export const SOCKET_NAMESPACE = "/notifications";
/** Not /socket.io: that path belongs to social-service behind the same web origin. */
export const SOCKET_PATH = "/notification-socket";
export const SOCKET_TOKEN_VERIFIER = Symbol("SOCKET_TOKEN_VERIFIER");

type NotificationSocket = Socket & { data: { actor: SocketActor; expiryTimer?: NodeJS.Timeout } };

/** Exact-match allowlist on the raw HTTP request, before any Socket.IO state exists. No Origin = refused. */
export function originAllowed(origin: string | undefined, allowed: Set<string>): boolean {
  return typeof origin === "string" && allowed.has(origin);
}

/** Token from `handshake.auth.accessToken` only; a token-looking key on the URL refuses the handshake. */
export function handshakeToken(handshake: { auth?: unknown; query?: Record<string, unknown> }): string | undefined {
  const query = handshake.query ?? {};
  if (["accessToken", "token", "access_token", "authorization"].some((key) => key in query)) return undefined;
  const token = (handshake.auth as { accessToken?: unknown } | undefined)?.accessToken;
  return typeof token === "string" && token.length > 0 && token.length <= 8192 ? token : undefined;
}

/**
 * Socket.IO server (namespace /notifications, path /notification-socket) on the Nest HTTP server.
 * Push only: the server never listens to client events. Each socket joins `user:<userId>` from the
 * verified token, receives the current unread totals once, and is closed when its token expires.
 */
@Injectable()
export class NotificationGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private io?: Server;
  private namespace?: Namespace;
  private redisClients?: { pub: RedisClientType; sub: RedisClientType };

  constructor(
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(NOTIFICATION_CONFIG) private readonly config: NotificationConfig,
    @Inject(NotificationRealtime) private readonly realtime: NotificationRealtime,
    @Inject(SOCKET_TOKEN_VERIFIER) private readonly verify: SocketTokenVerifier,
  ) {}

  onApplicationBootstrap() {
    const httpServer = this.adapterHost.httpAdapter?.getHttpServer() as HttpServer | undefined;
    if (httpServer) this.attach(httpServer);
  }

  attach(httpServer: HttpServer) {
    const origins = new Set(this.config.socketAllowedOrigins);
    this.io = new Server(httpServer, {
      path: SOCKET_PATH,
      serveClient: false,
      // Clients send nothing but the handshake.
      maxHttpBufferSize: 8 * 1024,
      cors: { origin: [...origins], credentials: false },
      allowRequest: (req: IncomingMessage, callback) => {
        const ok = originAllowed(req.headers.origin, origins);
        if (!ok) this.telemetry.metrics.socketRejected.inc({ reason: "origin" });
        callback(ok ? null : "ORIGIN_NOT_ALLOWED", ok);
      },
    });
    this.io.of("/").use((_socket, next) => next(new Error("NAMESPACE_NOT_FOUND")));
    this.namespace = this.io.of(SOCKET_NAMESPACE);
    this.namespace.use((socket, next) => void this.authenticate(socket as NotificationSocket, next));
    this.namespace.on("connection", (socket) => this.onConnection(socket as NotificationSocket));
    this.realtime.attach(this.namespace, false);
    if (this.config.redisUrl && this.config.socketIoRedisAdapterEnabled) {
      void this.enableRedisAdapter(this.config.redisUrl);
    }
    return this.io;
  }

  async enableRedisAdapter(
    redisUrl: string,
    factory: (opts: { url: string }) => RedisClientType = (opts) => createClient(opts) as RedisClientType,
  ): Promise<boolean> {
    if (!this.io || !this.namespace) return false;
    const pub = factory({ url: redisUrl });
    const sub = pub.duplicate() as RedisClientType;
    pub.on("error", (err: unknown) => {
      this.telemetry.logger.warn({ err: String(err) }, "notification.socket_redis_pub_error");
    });
    sub.on("error", (err: unknown) => {
      this.telemetry.logger.warn({ err: String(err) }, "notification.socket_redis_sub_error");
    });
    try {
      await Promise.all([pub.connect(), sub.connect()]);
      this.io.adapter(createAdapter(pub, sub));
      this.redisClients = { pub, sub };
      this.realtime.attach(this.namespace, true);
      this.telemetry.logger.info("notification.socket_redis_adapter_enabled");
      return true;
    } catch (err) {
      this.telemetry.logger.warn({ err: String(err) }, "notification.socket_redis_adapter_failed");
      await Promise.allSettled([pub.quit(), sub.quit()]);
      return false;
    }
  }

  async onModuleDestroy() {
    if (!this.io) return;
    this.realtime.attach(undefined, false);
    this.io.disconnectSockets(true);
    // The HTTP server itself is closed by Nest; only the engine is shut down here.
    this.io.engine.close();
    this.io = undefined;
    this.namespace = undefined;
    if (this.redisClients) {
      const { pub, sub } = this.redisClients;
      this.redisClients = undefined;
      await Promise.allSettled([pub.quit(), sub.quit()]);
    }
  }

  private async authenticate(socket: NotificationSocket, next: (error?: Error) => void) {
    const token = handshakeToken(socket.handshake);
    if (!token) {
      this.telemetry.metrics.socketRejected.inc({ reason: "missing_token" });
      return next(new Error("UNAUTHENTICATED"));
    }
    try {
      socket.data.actor = await this.verify(token);
      next();
    } catch (error) {
      const code = error instanceof SocketAuthError ? error.code : "UNAUTHENTICATED";
      this.telemetry.metrics.socketRejected.inc({
        reason: code === "IDENTITY_UNAVAILABLE" ? "identity_unavailable" : "invalid_token",
      });
      next(new Error(code));
    }
  }

  private onConnection(socket: NotificationSocket) {
    const actor = socket.data.actor;
    this.telemetry.metrics.socketConnections.inc();
    void socket.join(userRoom(actor.userId));
    const delay = Math.max(0, Math.min(actor.expiresAt - Date.now(), 2_147_000_000));
    socket.data.expiryTimer = setTimeout(() => {
      // The client refreshes its session and reconnects with the new token.
      socket.emit("error", { code: "TOKEN_EXPIRED", requestId: randomUUID() });
      socket.disconnect(true);
    }, delay);
    socket.data.expiryTimer.unref();
    socket.on("disconnect", () => {
      clearTimeout(socket.data.expiryTimer);
      this.telemetry.metrics.socketConnections.dec();
    });
    // Initial totals, so a (re)connected tab catches up on whatever it missed while offline.
    void this.realtime.guard(NOTIFICATION_READ_STATE, async () => {
      const counts = await this.realtime.counts(actor.userId);
      if (socket.connected) socket.emit(NOTIFICATION_READ_STATE, counts);
    });
  }
}
