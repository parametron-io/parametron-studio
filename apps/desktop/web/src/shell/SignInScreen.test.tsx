import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SignInScreen, type SignInScreenProps } from "./SignInScreen";

const props: SignInScreenProps = {
  serverUrl: "https://pdm.example.test",
  username: "",
  password: "",
  busy: false,
  onUsernameChange: vi.fn(),
  onPasswordChange: vi.fn(),
  onSubmit: vi.fn(),
  onUseAnotherServer: vi.fn(),
};

describe("SignInScreen", () => {
  it("shows the first letters of a company without a logo", () => {
    const { container } = render(<SignInScreen {...props} company={{ name: "acme  machinery ltd" }} />);
    expect(container.querySelector(".studio-auth-logo")).toHaveTextContent("AM");
    expect(screen.getByText("No account? Ask your administrator.")).toBeVisible();
  });

  it("names the empty field and moves the focus to it", () => {
    const { rerender } = render(<SignInScreen {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByText("Enter your username.")).toBeVisible();
    expect(screen.getByText("Enter your password.")).toBeVisible();
    expect(screen.getByLabelText("Username")).toHaveFocus();

    rerender(<SignInScreen {...props} username="alice" />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.queryByText("Enter your username.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toHaveFocus();
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it("goes back to the password after a refused sign-in", () => {
    const filled = { ...props, username: "alice", password: "wrong" };
    const { rerender } = render(<SignInScreen {...filled} busy />);
    rerender(<SignInScreen {...filled} errorCode="invalid_credentials" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Wrong username or password.");
    expect(screen.getByLabelText("Password")).toHaveFocus();
  });
});
