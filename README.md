# OurNetWorth

OurNetWorth is a static web app with Supabase email/password authentication and a shared household portfolio. Portfolio rows are stored in Supabase and protected by PostgreSQL row-level security (RLS). Members can use separate accounts on different devices.

## Set up Supabase

1. Create a Supabase project and keep its database password private.
2. In **SQL Editor**, run [`supabase/schema.sql`](./supabase/schema.sql).
3. In **Authentication → Providers → Email**, enable email/password sign-in. Keep email confirmation enabled if you want verified addresses.
4. In **Authentication → URL Configuration**, set the Site URL to your app URL. Add the exact local app URL and deployed app URL to Redirect URLs. Password recovery and email confirmation return to the current app URL.
5. Add your Supabase **Project URL** and **anon / publishable key** to `config.js`. These are browser-visible values; they are not database passwords. Never use a `service_role` or secret key in this app.
6. Serve the app over HTTP for local testing, for example: `python3 -m http.server 8000`, then open `http://localhost:8000`. Add that URL to Supabase Redirect URLs.
7. Create an account for each of you using **Create an account** in the app, and complete any email confirmations.
8. In **SQL Editor**, open [`supabase/bootstrap-household.example.sql`](./supabase/bootstrap-household.example.sql), replace the two email placeholders in the editor with your account emails, and run it once. Do not save real addresses in the repository. This creates a household with exactly those two members.
9. After both accounts can sign in, disable new user sign-ups in Supabase Auth settings. Existing users can still sign in. The database RLS policies remain the protection for portfolio data.

## Deploying

The app can be deployed as a static site, including GitHub Pages. The app code and Supabase anon key are visible to visitors by design; authentication and RLS—not a hidden frontend URL or private GitHub repository—protect portfolio data. Anyone who is not in the household gets no access to the rows. Do not store portfolio values, exports, passwords, database passwords, or service-role keys in GitHub.

Add your deployed app URL to Supabase Redirect URLs before using email confirmation or password recovery. Use HTTPS for a public deployment.

## Moving an existing portfolio

Before switching from the device-only version, export its entries to CSV using **Export as CSV**. After both accounts are linked to the household, choose **Import CSV** in the shared app. Import adds a copy; it does not replace existing entries. The old version started with illustrative sample values, so review the CSV before importing it.

Entries are periodically refreshed from the server and reloaded when the app regains focus. Use **Export as CSV** for a separate backup. Supabase stores the shared data; as with any hosted database, its project administrators/provider are within the hosting trust boundary.
