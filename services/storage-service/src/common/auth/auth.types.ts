import type { Actor } from "@badminton/auth-contracts";
import type { Request } from "express";

export interface AuthRequest extends Request {
  requestId?: string;
  actor?: Actor;
}
