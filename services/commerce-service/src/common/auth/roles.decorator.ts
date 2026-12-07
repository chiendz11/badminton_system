import type { Role } from "@badminton/auth-contracts";
import { SetMetadata } from "@nestjs/common";

export const ROLES_KEY = "commerce_roles";
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);