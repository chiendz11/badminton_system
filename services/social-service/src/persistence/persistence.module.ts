import { Global, Inject, Injectable, Module, OnModuleInit } from "@nestjs/common";
import { getConnectionToken, MongooseModule } from "@nestjs/mongoose";
import type { Connection } from "mongoose";
import { positiveInt } from "../common/config/environment";
import {
  ConversationSchema,
  FriendshipSchema,
  IdempotencySchema,
  InboxSchema,
  MessageSchema,
  MODELS,
  OutboxSchema,
  ReadCursorSchema,
} from "./schemas";

const IDEMPOTENCY_TTL_SECONDS = positiveInt(process.env.IDEMPOTENCY_TTL_SECONDS, 86_400, 60);
IdempotencySchema.index({ createdAt: 1 }, { expireAfterSeconds: IDEMPOTENCY_TTL_SECONDS });

const features = MongooseModule.forFeature([
  { name: MODELS.Friendship, schema: FriendshipSchema },
  { name: MODELS.Conversation, schema: ConversationSchema },
  { name: MODELS.Message, schema: MessageSchema },
  { name: MODELS.ReadCursor, schema: ReadCursorSchema },
  { name: MODELS.Outbox, schema: OutboxSchema },
  { name: MODELS.Inbox, schema: InboxSchema },
  { name: MODELS.Idempotency, schema: IdempotencySchema },
]);

/** Builds unique indexes before the service accepts traffic; uniqueness is part of the domain rules. */
@Injectable()
export class IndexBootstrap implements OnModuleInit {
  constructor(@Inject(getConnectionToken()) private readonly connection: Connection) {}

  async onModuleInit() {
    await Promise.all(Object.values(this.connection.models).map((model) => model.init()));
  }
}

@Global()
@Module({
  imports: [
    MongooseModule.forRootAsync({
      useFactory: () => ({
        uri: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/badminton_social",
        serverSelectionTimeoutMS: 5000,
        autoIndex: true,
      }),
    }),
    features,
  ],
  providers: [IndexBootstrap],
  exports: [features],
})
export class PersistenceModule {}
