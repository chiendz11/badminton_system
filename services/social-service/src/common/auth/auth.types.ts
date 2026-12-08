import type { Request } from "express";
import type { VerifiedActor } from "./verify-actor";

export interface AuthRequest extends Request {
  actor?: VerifiedActor;
  requestId?: string;
}
