import { lazy, Suspense } from "react";
import DefaultPage from "keycloakify/login/DefaultPage";
import DefaultTemplate from "keycloakify/login/Template";
import type { KcContext as BaseKcContext } from "keycloakify/login/KcContext";
import type { KcContext } from "./KcContext";
import { useI18n } from "./i18n";

const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));
const LoginResetPassword = lazy(() => import("./pages/LoginResetPassword"));
const LoginUpdatePassword = lazy(() => import("./pages/LoginUpdatePassword"));
const LoginVerifyEmail = lazy(() => import("./pages/LoginVerifyEmail"));
const Info = lazy(() => import("./pages/Info"));
const ErrorPage = lazy(() => import("./pages/Error"));
const UserProfileFormFields = lazy(
  () => import("keycloakify/login/UserProfileFormFields"),
);

export default function KcPage({ kcContext }: { kcContext: KcContext }) {
  const { i18n } = useI18n({ kcContext });

  return (
    <Suspense>
      {(() => {
        switch (kcContext.pageId) {
          case "login.ftl":
            return <Login kcContext={kcContext} />;
          case "register.ftl":
            return <Register kcContext={kcContext} />;
          case "login-reset-password.ftl":
            return <LoginResetPassword kcContext={kcContext} />;
          case "login-update-password.ftl":
            return <LoginUpdatePassword kcContext={kcContext} />;
          case "login-verify-email.ftl":
            return <LoginVerifyEmail kcContext={kcContext} />;
          case "info.ftl":
            return <Info kcContext={kcContext} />;
          case "error.ftl":
            return <ErrorPage kcContext={kcContext} />;
          default:
            return (
              <DefaultPage
                kcContext={kcContext as BaseKcContext}
                i18n={i18n}
                Template={DefaultTemplate}
                doUseDefaultCss={true}
                UserProfileFormFields={UserProfileFormFields}
                doMakeUserConfirmPassword={true}
              />
            );
        }
      })()}
    </Suspense>
  );
}
