import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddressField, AmountField, DonePass, ReviewScreen, SendBody } from "./send-ui";

afterEach(() => {
  cleanup();
});

describe("AmountField", () => {
  it("sets aria-invalid, aria-describedby, and role='alert' when an error is shown", () => {
    render(
      <SendBody>
        <AmountField
          id="send-amount"
          value="0.01"
          onChange={() => {}}
          error="Minimum transfer is 1 USDC."
        />
      </SendBody>,
    );

    const input = screen.getByLabelText("You send");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("send-amount-err");

    const alert = screen.getByRole("alert");
    expect(alert.id).toBe("send-amount-err");
    expect(alert.textContent).toBe("Minimum transfer is 1 USDC.");
  });

  it("omits error aria attributes and renders hint and Max action when valid", () => {
    const onMax = vi.fn();
    render(
      <SendBody>
        <AmountField
          id="send-amount"
          value="25"
          onChange={() => {}}
          hint="Up to 100 USDC per transfer."
          balance={{ text: "42.50", onMax }}
        />
      </SendBody>,
    );

    const input = screen.getByLabelText("You send");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Up to 100 USDC per transfer.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Max" }));
    expect(onMax).toHaveBeenCalledTimes(1);
  });
});

describe("AddressField", () => {
  it("renders address errors with role='alert' and wires aria-invalid / aria-describedby", () => {
    render(
      <SendBody>
        <AddressField
          id="dest-addr"
          label="Their Base address"
          value="not-an-address"
          onChange={() => {}}
          receiver={{
            from: "stellar",
            to: "base",
            ok: false,
            error: "Enter a valid EVM address",
          }}
        />
      </SendBody>,
    );

    const textarea = screen.getByLabelText("Their Base address");
    expect(textarea.getAttribute("aria-invalid")).toBe("true");
    expect(textarea.getAttribute("aria-describedby")).toBe("dest-addr-error");

    const alert = screen.getByRole("alert");
    expect(alert.id).toBe("dest-addr-error");
    expect(alert.textContent).toBe("Enter a valid EVM address");
  });

  it("does not render an alert when the receiver address is valid", () => {
    render(
      <SendBody>
        <AddressField
          id="dest-addr"
          label="Their Base address"
          value="0x1111111111111111111111111111111111111111"
          onChange={() => {}}
          receiver={{
            from: "stellar",
            to: "base",
            ok: true,
            error: null,
          }}
        />
      </SendBody>,
    );

    const textarea = screen.getByLabelText("Their Base address");
    expect(textarea.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("ReviewScreen", () => {
  it("renders amount, destination, checked items, and fires onPay when enabled", () => {
    const onPay = vi.fn();
    render(
      <SendBody>
        <ReviewScreen
          from="stellar"
          to="base"
          address="0x1111111111111111111111111111111111111111"
          onBack={() => {}}
          rows={[
            { label: "You send", value: "25.00 USDC" },
            { label: "Fees", value: "0.05 USDC" },
          ]}
          receive={{ label: "They get", amount: "24.95" }}
          payLabel="Send 25.00 USDC"
          onPay={onPay}
          checks={["Recipient address format verified"]}
        />
      </SendBody>,
    );

    expect(screen.getByText("You send")).toBeTruthy();
    expect(screen.getByText("25.00 USDC")).toBeTruthy();
    expect(screen.getByText("Recipient address format verified")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Send 25.00 USDC" }));
    expect(onPay).toHaveBeenCalledTimes(1);
  });
});

describe("DonePass", () => {
  const baseProps = {
    from: "stellar",
    to: "base",
    address: "0x1111111111111111111111111111111111111111",
    got: { amount: "24.95" },
    paid: "25.00 USDC",
    fees: "0.05 USDC",
    date: "18 Dec",
  };

  it("shows 'Send again' for the sender's own pass and calls onAgain", () => {
    const onAgain = vi.fn();
    render(
      <SendBody>
        <DonePass {...baseProps} onAgain={onAgain} />
      </SendBody>,
    );

    const btn = screen.getByRole("button", { name: "Send again" });
    fireEvent.click(btn);
    expect(onAgain).toHaveBeenCalledTimes(1);
  });

  it("hides 'Send again' on a public receipt pass with custom actions or without onAgain", () => {
    const onAgain = vi.fn();
    render(
      <SendBody>
        <DonePass
          {...baseProps}
          onAgain={onAgain}
          actions={<a href="/transfers">Back to transfers</a>}
        />
      </SendBody>,
    );

    expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to transfers" })).toBeTruthy();

    cleanup();
    render(
      <SendBody>
        <DonePass {...baseProps} />
      </SendBody>,
    );
    expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
  });
});
