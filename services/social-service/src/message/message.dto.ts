import { IsString, IsUUID, Matches, ValidateBy } from "class-validator";

export const CLIENT_MESSAGE_ID = /^[A-Za-z0-9_-]{8,128}$/;

/** Upper bound of a message, in Unicode code points (what JSON Schema maxLength counts, emoji = 1). */
export const MESSAGE_MAX_CODE_POINTS = 4000;

/**
 * One rule for REST, socket and the web composer: a string with at least one non-whitespace
 * character and at most MESSAGE_MAX_CODE_POINTS code points. The content is stored exactly as sent
 * (not trimmed), so a retried clientMessageId compares against the same text.
 */
export function isValidMessageContent(value: unknown): value is string {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  // Cheap reject before counting: every code point is 1 or 2 UTF-16 units.
  if (value.length > MESSAGE_MAX_CODE_POINTS * 2) return false;
  return Array.from(value).length <= MESSAGE_MAX_CODE_POINTS;
}

export class MessageCreateDto {
  @IsString()
  @Matches(CLIENT_MESSAGE_ID)
  clientMessageId!: string;

  @ValidateBy({
    name: "isValidMessageContent",
    validator: {
      validate: (value: unknown) => isValidMessageContent(value),
      defaultMessage: () =>
        `content phải có ít nhất một ký tự không phải khoảng trắng và tối đa ${MESSAGE_MAX_CODE_POINTS} ký tự`,
    },
  })
  content!: string;
}

export class ReadRequestDto {
  @IsUUID()
  messageId!: string;
}
