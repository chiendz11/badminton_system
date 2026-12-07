import type { Actor } from "@badminton/auth-contracts";
import type { RequestWithContext } from "../http/request-context";

export interface AuthRequest extends RequestWithContext {
  actor?: Actor;
}