import {
  BadRequestException,
  HttpException,
  PayloadTooLargeException,
} from "@nestjs/common";

export const INVALID_JSON_MESSAGE = "Nội dung yêu cầu không phải JSON hợp lệ";
export const PAYLOAD_TOO_LARGE_MESSAGE = "Nội dung yêu cầu quá lớn";
export const BAD_REQUEST_MESSAGE = "Yêu cầu không hợp lệ";

/**
 * 4xx status of a client-facing `http-errors` error (body-parser, raw-body
 * mark those with `expose: true`), if any.
 */
export function clientErrorStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const { status, statusCode, expose } = error as {
    status?: unknown;
    statusCode?: unknown;
    expose?: unknown;
  };
  if (expose !== true) return null;
  const value = typeof status === "number" ? status : statusCode;
  return typeof value === "number" && value >= 400 && value < 500
    ? value
    : null;
}

/** HttpException for a non-Nest error that carries a 4xx status, else null. */
export function statusException(error: unknown): HttpException | null {
  const status = clientErrorStatus(error);
  if (status === null) return null;
  return status === 413
    ? new PayloadTooLargeException(PAYLOAD_TOO_LARGE_MESSAGE)
    : new HttpException(BAD_REQUEST_MESSAGE, status);
}

/**
 * Maps a body-parser failure to an HttpException with a generic Vietnamese
 * message: the parser's own text ("Unexpected token…") never reaches clients.
 */
export function bodyParserException(error: unknown): unknown {
  if (error instanceof HttpException) return error;
  const type = (error as { type?: unknown } | null)?.type;
  if (type === "entity.parse.failed" || error instanceof SyntaxError)
    return new BadRequestException(INVALID_JSON_MESSAGE);
  return statusException(error) ?? error;
}

/** Express error middleware placed right after the body parsers. */
export function bodyParserErrors(
  error: unknown,
  _req: unknown,
  _res: unknown,
  next: (error: unknown) => void,
) {
  next(bodyParserException(error));
}
