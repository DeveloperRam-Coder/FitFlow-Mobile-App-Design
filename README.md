# FitFlow

FitFlow is a multi-tenant gym operations app: an Expo React Native Android client and a NestJS API backed by SQLite and Prisma.

## Project layout

- `client/` — Expo Android app (dashboard, members, attendance, payments, plans, and account screens)
- `server/` — NestJS REST API, JWT authentication, and Prisma schema

## Run locally

1. In `server/`, copy `.env.example` to `.env`, then run `npm install`, `npm run db:generate`, `npm run db:push`, and `npm run start:dev`. SQLite stores the local database at `server/prisma/fitflow.db`; no database service is required.
2. In `client/`, run `npm install` and `npm run start`. Use an Android emulator or Expo Go.
3. Keep the phone and development computer on the same Wi-Fi when scanning the Expo Go QR code. Expo Go uses the development server's LAN hostname for API requests automatically. To override it, set `EXPO_PUBLIC_API_URL`, for example `http://192.168.1.20:3000/api`, then restart Expo.
4. Create a gym owner account in the app. Each account's gym data is scoped by the authenticated gym ID.

The Android emulator uses `http://10.0.2.2:3000/api` by default. Online membership checkout uses Razorpay Payment Links, and WhatsApp messages are queued for opted-in members.

Member deletion deactivates the account, plan deletion archives it, and payment/attendance deletion records a void instead of erasing history. Voided payments are excluded from revenue; Razorpay-settled payments cannot be edited or voided outside a provider refund workflow.

Memberships can be listed per member, renewed with an active plan, edited, and cancelled/reactivated from the member list. Payment and attendance history remain available after a void; attendance can be filtered by UTC date.

## Demo records

To add repeatable sample data to a local gym, run `npm run db:seed:demo -- --confirm` from `server/`. The command adds 10 demo members, plans, memberships, payments, and attendance entries using synthetic names and reserved `.test` email addresses; it does not send WhatsApp messages. It retains existing demo records on reruns and never removes data. If the database has more than one gym, set `DEMO_GYM_ID` to the intended gym ID before running the command.

## Razorpay sandbox

1. In `server/.env`, set `RAZORPAY_MODE="test"`, then add your Razorpay **test-mode** key ID and key secret. Never put provider credentials in the client app.
2. Restart the API. Choose a member and plan in the app's Payments screen and start online checkout. The API creates the link from the plan price stored in the database; after paying with Razorpay's test instruments, return to the app to refresh the verified payment status.
3. For automatic updates, configure a Razorpay webhook at `https://<your-public-api-host>/api/payments/razorpay/webhook` for the `payment_link.paid` event and set the matching `RAZORPAY_WEBHOOK_SECRET`. `RAZORPAY_CALLBACK_URL` is optional and must be a public HTTPS URL; status refresh works without it.
4. From `server/`, run `npm run db:push` after changing the Prisma schema.

## WhatsApp Cloud API

Set `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` on the server, and create approved WhatsApp **utility** templates in the same language as `WHATSAPP_TEMPLATE_LANGUAGE`. Configure their names with the three `WHATSAPP_*_TEMPLATE` variables. The template body parameters must use these exact positional values:

| Default template | Body parameters in order |
| --- | --- |
| `fitflow_payment_receipt` | Member name, gym name, amount, payment date, plan/payment description |
| `fitflow_membership_expiry` | Member name, gym name, plan name, expiry date, days remaining |
| `fitflow_attendance_confirmation` | Member name, gym name, check-in time |

Messages are queued only when the member has explicitly opted in. Expiry reminders are queued at the configured local hour and days (`WHATSAPP_TIME_ZONE`, `WHATSAPP_REMINDER_HOUR`, `WHATSAPP_EXPIRY_REMINDER_DAYS`); pending messages are retried automatically. Check the authenticated `GET /api/whatsapp/status` endpoint for configured state and queue counts. Without credentials and approved templates, delivery cannot be tested against Meta.

## Checks

From `server/`, run `npm test` to build the API and run provider/helper and isolated API integration tests; tests do not send real payments or WhatsApp messages. From `client/`, run `npm run typecheck`. Live sandbox payments and WhatsApp delivery require provider credentials and an accessible webhook/template setup.

## Notes

The example Starter/Growth/Pro SaaS prices from the product brief (₹499 / ₹999 / ₹1,499 monthly) are proposed, not market-verified. This repository is a runnable starter implementation, not a deployed service. Set strong production secrets, configure HTTPS and database backups, and complete WhatsApp template/compliance setup before production use.