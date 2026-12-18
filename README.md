# FitFlow

FitFlow is a multi-tenant gym operations app: an Expo React Native Android client and a NestJS API backed by SQLite and Prisma.

## Project layout

- `client/` — Expo Android app (dashboard, members, memberships, payments, plans, and account screens)
- `server/` — NestJS REST API, JWT authentication, and Prisma schema

## Run locally

1. In `server/`, copy `.env.example` to `.env`, then run `npm install`, `npm run db:generate`, `npm run db:push`, and `npm run start:dev`. SQLite stores the local database at `server/prisma/fitflow.db`; no database service is required.
2. In `client/`, run `npm install` and `npm run start`. Expo Go supports manual payments and receipts. Razorpay checkout uses a native module and requires a rebuilt Android development/production app; it is not available in Expo Go.
3. Keep the phone and development computer on the same Wi-Fi when scanning the Expo Go QR code. Expo Go uses the development server's LAN hostname for API requests automatically. To override it, set `EXPO_PUBLIC_API_URL`, for example `http://192.168.1.20:3000/api`, then restart Expo.
4. Create a gym owner account in the app. Each account's gym data is scoped by the authenticated gym ID.

When updating an existing installation after a Prisma schema change, back up `server/prisma/fitflow.db`, run `npm run db:push` from `server/`, then restart the API before opening the client.

On first launch, the app checks whether an owner account exists and offers account setup when the database is empty. Registration creates the owner and gym together; older owner accounts without a linked gym are sent to Gym Setup before any dashboard data is requested. Registration collects owner and gym contact details. This starter currently has no invitation or centralized-provisioning feature; deployments that require one should restrict `/api/auth/register` at the deployment boundary.

The Android emulator uses `http://10.0.2.2:3000/api` by default. Payment invoices are derived from membership plan fees; transaction records remain in history, refunds are stored separately, and invoice overdue state is derived from the due date and outstanding balance.

To enable Razorpay, set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in the server environment and configure the provider webhook to call `/api/payments/razorpay/webhook`. Checkout payments are recorded as successful only after backend signature verification or a verified webhook.

To enable WhatsApp Cloud API messages, set `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` on the server. Messages are only sent for members who have explicitly opted in through the member form. Do not commit provider credentials.

Member deletion is permanent, plan deletion archives it, and payment deletion records a void instead of erasing history. Payment snapshots remain available if a member is removed. Voided payments are excluded from revenue.

Memberships can be listed per member, renewed with an active plan, edited, and cancelled/reactivated from the member list. Payment history remains available after a void.

## Demo records

To add repeatable sample data to a local gym, run `npm run db:seed:demo -- --confirm` from `server/`. The command adds 10 demo members, plans, memberships, and payments using synthetic names and reserved `.test` email addresses. It retains existing demo records on reruns and never removes data. If the database has more than one gym, set `DEMO_GYM_ID` to the intended gym ID before running the command.

## Checks

From `server/`, run `npm test` to build the API and run isolated API integration tests. From `client/`, run `npm run typecheck`.

## Notes

The example Starter/Growth/Pro SaaS prices from the product brief (₹499 / ₹999 / ₹1,499 monthly) are proposed, not market-verified. This repository is a runnable starter implementation, not a deployed service. Set strong production secrets and configure HTTPS and database backups before production use.