import { customClient } from "../lib/apiClient";
import { isLiveApi } from "../lib/config";

function privateRequest(token) {
  return {
    cache: "no-store",
    ...(token ? { anonymous: true, headers: { "X-C767-Booking-Token": token } } : {}),
  };
}

function bookingPath(bookingId) {
  return `/bookings/${encodeURIComponent(bookingId)}`;
}

export function getBookingNotificationConfig() {
  return isLiveApi ? customClient.get("/booking-notifications/config") : Promise.resolve(null);
}

export function bookingNotificationConfigForAccount(config, canUseAccountChannels) {
  if (!config || canUseAccountChannels) return config;
  const channels = (config.channels || []).filter((channel) => !channel.requiresAccount);
  return {
    ...config,
    channels,
    defaults: {
      ...config.defaults,
      channels: (config.defaults?.channels || []).filter((id) => channels.some((channel) => channel.id === id)),
    },
  };
}

export function getCustomerBookings() {
  return customClient.get("/bookings/customer", {}, privateRequest());
}

export function getCustomerBooking(bookingId, token) {
  return customClient.get(`${bookingPath(bookingId)}/manage`, {}, privateRequest(token));
}

export function cancelCustomerBooking(bookingId, token) {
  return customClient.post(`${bookingPath(bookingId)}/cancel`, {}, privateRequest(token));
}

export function getCustomerReminderDefaults() {
  return customClient.get("/booking-notifications/preferences", {}, privateRequest());
}

export function saveCustomerReminderDefaults(preferences) {
  return customClient.post("/booking-notifications/preferences", { preferences }, privateRequest());
}

export function getCustomerBookingNotifications(bookingId, token) {
  return customClient.get(`${bookingPath(bookingId)}/notifications`, { audience: "customer" }, privateRequest(token));
}

export function saveCustomerBookingNotifications(bookingId, selection, token) {
  return customClient.post(`${bookingPath(bookingId)}/notifications?audience=customer`, selection, privateRequest(token));
}

export function cancelCustomerBookingReminder(bookingId, reminderId, token) {
  return customClient.del(`${bookingPath(bookingId)}/notifications/${encodeURIComponent(reminderId)}?audience=customer`, privateRequest(token));
}
