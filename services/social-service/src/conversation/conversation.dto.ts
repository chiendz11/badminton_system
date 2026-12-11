import { IsIn, IsString, IsUUID, Length, ValidateIf } from "class-validator";
import { AppError } from "../common/http/app-error";

/** contracts/social ConversationCreate: oneOf PRIVATE | PASS_BOOKING | SOCIAL_SESSION. */
export class ConversationCreateDto {
  @IsIn(["PRIVATE", "PASS_BOOKING", "SOCIAL_SESSION"])
  type!: "PRIVATE" | "PASS_BOOKING" | "SOCIAL_SESSION";

  @ValidateIf((dto: ConversationCreateDto) => dto.type === "PRIVATE" || dto.peerUserId !== undefined)
  @IsString()
  @Length(1, 128)
  peerUserId?: string;

  @ValidateIf((dto: ConversationCreateDto) => dto.type === "PASS_BOOKING" || dto.postId !== undefined)
  @IsUUID()
  postId?: string;

  @ValidateIf((dto: ConversationCreateDto) => dto.type === "SOCIAL_SESSION" || dto.sessionId !== undefined)
  @IsUUID()
  sessionId?: string;
}

/** Enforces the oneOf branches (additionalProperties:false per branch). */
export function assertConversationBranch(dto: ConversationCreateDto) {
  if (
    (dto.type === "PRIVATE" && (dto.postId !== undefined || dto.sessionId !== undefined)) ||
    (dto.type === "PASS_BOOKING" && (dto.peerUserId !== undefined || dto.sessionId !== undefined)) ||
    (dto.type === "SOCIAL_SESSION" && (dto.peerUserId !== undefined || dto.postId !== undefined))
  ) {
    throw new AppError(
      400,
      "VALIDATION_FAILED",
      "PRIVATE chỉ nhận peerUserId, PASS_BOOKING chỉ nhận postId, SOCIAL_SESSION chỉ nhận sessionId",
    );
  }
}
