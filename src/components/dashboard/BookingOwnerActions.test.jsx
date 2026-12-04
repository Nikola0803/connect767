import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { cancelOwnerBooking, rescheduleOwnerBooking } from "../../data/ownerBookingNotifications";
import BookingOwnerActions from "./BookingOwnerActions";

vi.mock("../../data/ownerBookingNotifications", () => ({
  cancelOwnerBooking: vi.fn().mockResolvedValue({}),
  rescheduleOwnerBooking: vi.fn().mockResolvedValue({}),
}));

it("reschedules a rental by date and rejects a check-out before check-in", async () => {
  const onChange = vi.fn();
  render(<BookingOwnerActions booking={{
    id: 75,
    bookingType: "hotels",
    rateUnit: "night",
    checkIn: "2099-06-04",
    checkOut: "2099-06-06",
    canReschedule: true,
    paymentStatus: "paid",
  }} onChange={onChange} />);

  fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
  const checkIn = screen.getByLabelText("New check-in date");
  const checkOut = screen.getByLabelText("New check-out date");
  const save = screen.getByRole("button", { name: "Save new dates" });
  fireEvent.change(checkIn, { target: { value: "2099-06-08" } });
  expect(save).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("Choose a date after the start date.");
  fireEvent.change(checkOut, { target: { value: "2099-06-10" } });
  fireEvent.click(save);
  await waitFor(() => expect(onChange).toHaveBeenCalledWith("Booking rescheduled."));
  expect(rescheduleOwnerBooking).toHaveBeenCalledWith(75, { checkIn: "2099-06-08", checkOut: "2099-06-10" });
});

it("uses the cancellation route only when the owner confirms", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    const onChange = vi.fn();
    render(<BookingOwnerActions booking={{ id: 61, canCancel: true }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(cancelOwnerBooking).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("Booking canceled."));
    expect(cancelOwnerBooking).toHaveBeenCalledTimes(1);
    expect(cancelOwnerBooking).toHaveBeenCalledWith(61);
  } finally {
    confirm.mockRestore();
  }
});
