import { IsIn, IsString, IsUUID, Length, ValidateIf } from "class-validator";
import { AppError } from "../common/http/app-error";

/** contracts/social ConversationCreate: oneOf {type: PRIVATE, peerUserId} | {type: PASS_BOOKING, postId}. */
export class ConversationCreateDto {
  @IsIn(["PRIVATE", "PASS_BOOKING"])
  type!: "PRIVATE" | "PASS_BOOKING";

  @ValidateIf((dto: ConversationCreateDto) => dto.type === "PRIVATE" || dto.peerUserId !== undefined)
  @IsString()
  @Length(1, 128)
  peerUserId?: string;

  @ValidateIf((dto: ConversationCreateDto) => dto.type === "PASS_BOOKING" || dto.postId !== undefined)
  @IsUUID()
  postId?: string;
}

/** Enforces the oneOf branches (additionalProperties:false per branch). */
export function assertConversationBranch(dto: ConversationCreateDto) {
  if ((dto.type === "PRIVATE" && dto.postId !== undefined) || (dto.type === "PASS_BOOKING" && dto.peerUserId !== undefined))
    throw new AppError(400, "VALIDATION_FAILED", "PRIVATE chỉ nhận peerUserId, PASS_BOOKING chỉ nhận postId");
}
