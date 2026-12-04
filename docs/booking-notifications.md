# Connect767 booking notifications and reminders

## Existing infrastructure

The WordPress booking post remains authoritative for status, dates, payments, and listing ownership. Free bookings require owner confirmation. Paid bookings continue through the existing Stripe or PayPal verification path before confirmation. The notification worker reads those records. It uses the existing Connect767 email wrapper and the site's FluentSMTP/Brevo connection. In-app alerts use the same WordPress notification table and authenticated inbox API as community notifications.

## Booking and reminder controls

| Audience | Where to manage settings |
| --- | --- |
| Customer | Booking form and **My bookings**. Account defaults can be inherited or overridden for an individual booking. |
| Guest customer | **Manage booking** in a transactional email. The signed link gives access to a single booking and verifies control of its email address. |
| Listing owner | Dashboard → **Bookings & rentals**. Choose a listing for default notification settings, or open **Notifications & reminders** on an individual booking. |
| WordPress administrator | Connect767 → **Booking Notifications**. Review the queue, failures, handoffs, recent settings changes, and worker heartbeat. |

Optional reminders start off. Each party selects their own channels, preset or custom intervals, and quiet hours. Reminders can be canceled individually. Owners can configure independent defaults and the time zone for new bookings on each listing. Customers can manage their own consent. Staff assignment depends on a future delegated listing role.

The worker handles requests awaiting approval, requests awaiting payment, confirmation, payment receipt, reminders, reschedules, cancellations, declines, and completion. Owners can opt into notices for requests awaiting payment. Paid rescheduling preserves the verified charge and uses the existing availability checks. Changes that would alter the price require a separate booking and payment arrangement. Competing rental requests still use the directory's existing availability behavior.

The booking screens provide Google Calendar, Outlook, and downloadable ICS. Date-only rentals use an all-day event with checkout as the exclusive end date. ICS invitations use a stable booking UID. Imported events are managed by the calendar application and have no live synchronization with Connect767.

## Data and delivery

The plugin creates `{prefix}c767_booking_notification_jobs` on installation or on the first request after an in-place update. Rows hold a booking and listing reference, audience, channel, event, UTC delivery times, attempt count, status, a keyed recipient fingerprint, and a deduplication key. They contain no email address, phone number, meeting URL, or guest access token.

WordPress user metadata holds account defaults. Listing metadata holds owner defaults and the listing time zone. Booking metadata records the schedule in UTC with its original local time zone, independent overrides, customer account association when available, and verified email status. The audit list retains the latest 200 preference changes with role, reference, and time.

One worker can claim each scheduled attempt. A worker checks current booking status, payment, schedule, recipient, and consent immediately before handoff. Reschedules reconcile obsolete reminder times. Cancellations and opt-outs remove pending delivery eligibility. A known transport rejection gets up to three retries. A worker crash or ambiguous handoff is recorded for review so that a provider acceptance followed by a crash does not cause an automatic resend. WordPress mail acceptance is labeled **Sent**. Writing an alert to the user's in-app inbox is labeled **Delivered**.

The queue uses WooCommerce Action Scheduler when present and WordPress Cron otherwise. Jobs and delivery history persist across restarts. The admin view warns when the worker has missed its expected heartbeat. Limits constrain intervals per booking, reminders per contact and channel, and reminders per listing.

## Provider configuration and expected usage

Email uses the existing verified WordPress sender and SMTP configuration. No additional email API credential is required. In-app alerts require a signed-in account. SMS, WhatsApp, and push are hidden until a site-side adapter is enabled and verified. The `c767_booking_notification_providers` filter accepts adapters with an availability check, verified and consented recipient resolver, and a send callback. The callback receives a generic update and a stable idempotency key. Provider secrets belong in server configuration, with access restricted to the worker. Avoid exposing a contact address or guest capability in external provider metadata.

A confirmation typically produces one email to the customer and one to the owner. A reminder interval can add one handoff per opted-in audience and channel. Payment receipts and other status events add their own handoffs. In-app alerts have no external messaging charge. Email usage counts against the existing plan, so the incremental cost depends on its quota and billing terms. The admin page reports recent handoffs by channel. SMS, WhatsApp, and push delivery and pricing require provider selection and testing.

## Files and tests

- [Booking REST and lifecycle](../connect767-cms/includes/class-rest-bookings.php) connects requests, approval, payment verification, changes to dates, cancellation, and completion to the notification service. [Guest capability requests](../connect767-cms/includes/class-cors.php) are accepted only where the site's CORS rules allow them.
- [Notification preferences and policy](../connect767-cms/includes/class-booking-notifications.php), [durable queue](../connect767-cms/includes/class-booking-notification-queue.php), [message and calendar rendering](../connect767-cms/includes/class-booking-notification-messages.php), and [WordPress administration](../connect767-cms/includes/class-booking-notification-admin.php) hold the server implementation.
- [Booking form](../src/components/BookingForm.jsx), [My bookings](../src/pages/CustomerBookingsPage.jsx), [owner dashboard](../src/pages/DashboardPage.jsx), [shared booking settings and alerts](../src/components/booking), and [calendar links](../src/lib/bookingCalendar.js) hold the customer and owner interfaces.
- [WordPress integration fixture](../scripts/test-booking-notifications.php) uses synthetic accounts and intercepts every outgoing message. [Customer browser fixture](../tests/browser/customer-bookings.pw.js) and [owner browser fixture](../tests/browser/booking-notifications.pw.js) exercise the responsive interfaces with a simulated CMS.

The isolated WordPress checks exercise free and verified paid lifecycle transitions, guest and account separation, preset and custom offsets, short-notice bookings, a canceled reminder, a canceled booking, rescheduling, worker retries, deduplication, in-app storage, and calendar contents. Email checks inspect the rendered handoff locally. A provider-delivered inbox receipt requires the administrator's staging test.

The exact 2.14.0 staging ZIP replaced 2.13.8 successfully on WordPress 7.1.5 with PHP 8.3.37. The plugin remained active, saved data persisted, the worker event was scheduled, and the admin page rendered. All 18 WordPress assertions passed. The confirmation email's labeled calendar links fit at 390px and 920px in Chromium. The frontend passed 815 Vitest tests, eight owner and guest browser checks across Android Chromium, iPhone and iPad WebKit, and desktop Chromium, and the production build and performance budget. The existing 3D product chunk remains above the build advisory threshold.

## Staging and rollout

1. Back up the database and keep the CMS 2.13.8 ZIP and Git commit `b7df9d8` as rollback points.
2. Install the candidate plugin in place on staging. Deploy the matching frontend and make sure `/my-bookings` is served.
3. Configure the hosting scheduler to run WordPress due events every minute. Use the WordPress filesystem path and the account that owns the installation. An example hosting cron command is shown below.
4. Verify the **Booking Notifications** heartbeat, send an admin test to an authorized test inbox, and confirm receipt there. Check the existing FluentSMTP/Brevo delivery logs before opening the feature to production bookings.
5. Exercise a free request and a verified payment on staging, using synthetic recipients and payment test mode. Check separate reminders for the customer and owner, then reschedule and cancel the booking. Observe the pending queue after each action.
6. Promote the paired backend and frontend after the scheduler and authorized inbox test pass. Check the heartbeat and monitor failed jobs after promotion.

```sh
* * * * * /absolute/path/to/wp --path=/absolute/path/to/wordpress cron event run --due-now
```

The dedicated command `wp connect767 booking-notifications run` processes the next due batch for diagnosis. The normal host cron remains responsible for all due WordPress events, including reconciling inherited reminder settings. See the [WordPress system scheduler guide](https://developer.wordpress.org/plugins/cron/hooking-wp-cron-into-the-system-task-scheduler/) and [Action Scheduler API](https://actionscheduler.org/api/). For out-of-band email delivery confirmation, see [Brevo transactional webhooks](https://developers.brevo.com/docs/transactional-webhooks).

## Rollback

Pause the booking worker, deploy the frontend back to the verified rollback commit, and replace the active plugin in place with the prior ZIP. The older plugin resumes its existing confirmation and request email flow. Keep the queue and metadata for investigation. Before a later re-enable, inspect the backlog and the cutoff time to avoid sending notifications for obsolete bookings.
