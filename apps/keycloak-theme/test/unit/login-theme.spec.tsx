import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { createGetKcContextMock } from "keycloakify/login/KcContext";
import KcPage from "../../src/login/KcPage";
import type { KcContextExtension, KcContextExtensionPerPage } from "../../src/login/KcContext";

const { getKcContextMock } = createGetKcContextMock<
  KcContextExtension,
  KcContextExtensionPerPage
>({
  kcContextExtension: {},
  kcContextExtensionPerPage: {},
});

describe("Keycloakify badminton login theme", () => {
  it("renders Google Sign-In button and self-registration link for badminton-web", async () => {
    const kcContext = getKcContextMock({
      pageId: "login.ftl",
      overrides: {
        client: { clientId: "badminton-web" },
        realm: {
          registrationAllowed: true,
          resetPasswordAllowed: true,
          password: true,
          rememberMe: true,
          loginWithEmailAllowed: true,
        },
        social: {
          displayInfo: true,
          providers: [
            {
              alias: "google",
              providerId: "google",
              displayName: "Google",
              loginUrl: "https://auth.badminton.local/realms/badminton/broker/google/login",
            },
          ],
        },
      },
    });

    render(<KcPage kcContext={kcContext} />);
    expect(await screen.findByRole("heading", { name: "Đăng nhập" })).toBeInTheDocument();
    expect(screen.getByText("Tiếp tục với Google")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Đăng ký ngay" })).toBeInTheDocument();
    expect(screen.queryByText("ADMIN")).not.toBeInTheDocument();
  });

  it("hides Google Sign-In and registration for badminton-admin portal", async () => {
    const kcContext = getKcContextMock({
      pageId: "login.ftl",
      overrides: {
        client: { clientId: "badminton-admin" },
        realm: {
          registrationAllowed: true,
          resetPasswordAllowed: true,
          password: true,
          rememberMe: true,
          loginWithEmailAllowed: true,
        },
        social: {
          displayInfo: true,
          providers: [
            {
              alias: "google",
              providerId: "google",
              displayName: "Google",
              loginUrl: "https://auth.badminton.local/realms/badminton/broker/google/login",
            },
          ],
        },
      },
    });

    render(<KcPage kcContext={kcContext} />);
    expect(
      await screen.findByRole("heading", { name: "Đăng nhập quản trị" }),
    ).toBeInTheDocument();
    expect(screen.getByText("ADMIN")).toBeInTheDocument();
    expect(screen.queryByText("Tiếp tục với Google")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Đăng ký ngay" })).not.toBeInTheDocument();
  });
});
