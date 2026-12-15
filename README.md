# The Good Batch Bakery

Mobile menu, photo manager and order inbox for Cloudflare Workers. The public menu is available at / and the owner signs in at /manage. The app accepts order requests only. No payments are taken.

## Start locally

Use Node 22 or newer. Put a test OWNER_EMAIL and a unique ADMIN_PASSWORD (16+ characters) in a local .dev.vars file. Use disposable data. Run `npx wrangler dev` and open the localhost URL. Run `node --test mail.test.mjs` to test simulated email failure and recovery.

## Deploy

Deploy with `npx wrangler deploy` from the repository root. The build script copies only public assets into dist. The SQLite Durable Object is created automatically. A static-only host cannot run checkout or the editor.

Set these secrets in the Worker settings or with `npx wrangler secret put NAME`. Never commit their values.

- OWNER_EMAIL is the login address and sole alert recipient.
- ADMIN_PASSWORD is a new, unique bakery password with at least 16 characters. Never use the owner's email password.
- RESEND_API_KEY is a sending-only Resend credential.
- MAIL_FROM is a sender authorized by Resend.

Keep preview environments separate from production secrets and data. Confirm the menu and verify the alert destination before accepting orders. Without owner credentials, the storefront stays in browse mode. Without email configuration, orders remain in the manager inbox.

## Daily use

Open Menu & photos to add items, edit prices, replace a photo or uncheck availability. Save to publish. The browser reduces uploads to JPEG at up to 1200 pixels and strips metadata through canvas conversion. The seed menu initializes new storage only.

Orders are stored before the alert is attempted. Refresh the inbox for changes. Failed alerts retry up to five total attempts. Retry email requeues a request. Accepted means the provider accepted it for delivery. The manager displays up to 200 orders, unfinished first. Customer details remain in storage when marked complete. Plan data retention before launch. Sign out after use on shared devices.
