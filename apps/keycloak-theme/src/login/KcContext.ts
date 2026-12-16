import type { ExtendKcContext } from "keycloakify/login/KcContext";

export type KcContextExtension = {
  properties?: Record<string, string | undefined>;
};

export type KcContextExtensionPerPage = Record<string, Record<string, unknown>>;

export type KcContext = ExtendKcContext<KcContextExtension, KcContextExtensionPerPage>;
