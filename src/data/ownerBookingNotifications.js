import { customClient } from "../lib/apiClient";

const listingPath = (id) => `/listings/${encodeURIComponent(id)}/booking-notifications`;
const bookingPath = (id) => `/bookings/${encodeURIComponent(id)}/notifications`;
const ownerQuery = "?audience=owner";

export function getOwnerListingNotificationPreferences(id) {
  return customClient.get(listingPath(id), {}, { cache: "no-store" });
}

export function saveOwnerListingNotificationPreferences(id, preferences, bookingTimezone) {
  return customClient.post(listingPath(id), { preferences, bookingTimezone });
}

export function getOwnerBookingNotifications(id) {
  return customClient.get(bookingPath(id), { audience: "owner" }, { cache: "no-store" });
}

export function saveOwnerBookingNotificationPreferences(id, preferences) {
  return customClient.post(`${bookingPath(id)}${ownerQuery}`, { preferences });
}

export function inheritOwnerListingNotificationPreferences(id) {
  return customClient.post(`${bookingPath(id)}${ownerQuery}`, { inherit: true });
}

export function cancelOwnerBookingReminder(id, reminderId) {
  return customClient.del(`${bookingPath(id)}/${encodeURIComponent(reminderId)}${ownerQuery}`);
}

export function rescheduleOwnerBooking(id, preferences) {
  return customClient.post(`/bookings/${encodeURIComponent(id)}/reschedule`, preferences);
}

export function cancelOwnerBooking(id) {
  return customClient.post(`/bookings/${encodeURIComponent(id)}/cancel`, {});
}
