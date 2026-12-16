import { i18nBuilder } from "keycloakify/login/i18n";
import type { KcContext } from "./KcContext";

export const { useI18n, ofTypeI18n } = i18nBuilder
  .withThemeName<"badminton">()
  .build();

export type I18n = typeof ofTypeI18n;

export function isAdminClient(kcContext: KcContext): boolean {
  return kcContext.client?.clientId === "badminton-admin";
}
