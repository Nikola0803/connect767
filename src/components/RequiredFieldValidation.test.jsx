import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import RequiredFieldValidation from "./RequiredFieldValidation";
import { FormField, Input } from "./ui/FormField";

describe("RequiredFieldValidation", () => {
  it("marks missing required fields only after an invalid attempt and clears them when corrected", async () => {
    render(
      <>
        <RequiredFieldValidation />
        <form>
          <FormField label="Email" htmlFor="required-email">
            <Input id="required-email" type="email" required />
          </FormField>
          <button type="submit">Continue</button>
        </form>
      </>,
    );

    const input = screen.getByLabelText("Email");
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).toBeRequired();
    expect(input.labels[0].querySelector(".c767-required-marker")).toHaveAttribute("aria-hidden", "true");

    fireEvent.invalid(input);

    expect(await screen.findByRole("alert")).toHaveTextContent("Email is required.");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.form).toHaveAttribute("data-required-attempted", "true");

    fireEvent.change(input, { target: { value: "owner@connect767.com" } });

    await waitFor(() => {
      expect(input).not.toHaveAttribute("aria-invalid");
      expect(input.form).not.toHaveAttribute("data-required-attempted");
    });
  });

  it("associates form errors with the control and retains its existing hint", () => {
    render(
      <FormField label="Email" htmlFor="invalid-email" error="Enter a valid email address.">
        <Input id="invalid-email" type="email" aria-describedby="email-help" />
      </FormField>,
    );
    const input = screen.getByLabelText("Email");
    const errorId = screen.getByRole("alert").id;
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", `email-help ${errorId}`);
    expect(input).toHaveAccessibleDescription("Enter a valid email address.");
  });

  it("uses one warning when several required fields are missing", async () => {
    render(
      <>
        <RequiredFieldValidation />
        <form>
          <Input aria-label="First name" required />
          <Input aria-label="Last name" required />
        </form>
      </>,
    );

    fireEvent.invalid(screen.getByLabelText("First name"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Complete the highlighted required fields before continuing.",
    );
  });
});
