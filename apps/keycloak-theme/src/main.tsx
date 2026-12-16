import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createGetKcContextMock } from "keycloakify/login/KcContext";
import type { KcContext, KcContextExtension, KcContextExtensionPerPage } from "./login/KcContext";
import KcPage from "./login/KcPage";
import "./index.css";

declare global {
  interface Window {
    kcContext?: KcContext;
  }
}

const { getKcContextMock } = createGetKcContextMock<
  KcContextExtension,
  KcContextExtensionPerPage
>({
  kcContextExtension: {},
  kcContextExtensionPerPage: {},
  overrides: {
    client: {
      clientId: "badminton-web",
    },
  },
});

const kcContext = window.kcContext ?? getKcContextMock({ pageId: "login.ftl" });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <KcPage kcContext={kcContext} />
  </StrictMode>,
);
