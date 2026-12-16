import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AppIcon from "../../src/shared/ui/AppIcon";

describe("AppIcon", () => {
  it("resolves bare icon class names without fa- prefix as well as fa- prefixed ones", () => {
    const { container: bareTableTennis } = render(<AppIcon className="table-tennis" />);
    const { container: bareArrowUp } = render(<AppIcon className="arrow-up text-lg" />);
    const { container: bareQr } = render(<AppIcon className="qrcode" />);
    const { container: faUser } = render(<AppIcon className="fas fa-user" />);
    const { container: unknownIcon } = render(<AppIcon className="non-existent-icon-xyz" />);

    const fallbackHtml = unknownIcon.querySelector("svg")?.innerHTML;
    expect(bareTableTennis.querySelector("svg")?.innerHTML).not.toBe(fallbackHtml);
    expect(bareArrowUp.querySelector("svg")?.innerHTML).not.toBe(fallbackHtml);
    expect(bareQr.querySelector("svg")?.innerHTML).not.toBe(fallbackHtml);
    expect(faUser.querySelector("svg")?.innerHTML).not.toBe(fallbackHtml);
    expect(bareArrowUp.querySelector("svg")).toHaveClass("text-lg");
  });
});
