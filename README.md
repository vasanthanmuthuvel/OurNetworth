# OurNetWorth

OurNetWorth is a static web app with Supabase email/password authentication and a shared household portfolio. Portfolio rows are stored in Supabase and protected by PostgreSQL row-level security (RLS). Members can use separate accounts on different devices.

The portfolio table supports sorting by each column and filtering by category; search, category, and asset/liability views can be combined.

## Set up Supabase

1. Create a Supabase project and keep its database password private.
2. In **SQL Editor**, run [`supabase/schema.sql`](./supabase/schema.sql).
3. In **Authentication → Providers → Email**, enable email/password sign-in. Keep email confirmation enabled if you want verified addresses.
4. In **Authentication → URL Configuration**, set the Site URL to your app URL. Add the exact local app URL and deployed app URL to Redirect URLs. Password recovery and email confirmation return to the current app URL.
5. Add your Supabase **Project URL** and **anon / publishable key** to `config.js`. These are browser-visible values; they are not database passwords. Never use a `service_role` or secret key in this app.
6. Serve the app over HTTP for local testing, for example: `python3 -m http.server 8000`, then open `http://localhost:8000`. Add that URL to Supabase Redirect URLs.
7. In Supabase **Authentication → Users**, invite/create an account for each of you and complete any email confirmations. The app itself is sign-in only.
8. In **SQL Editor**, open [`supabase/bootstrap-household.example.sql`](./supabase/bootstrap-household.example.sql), replace the two email placeholders in the editor with your account emails, and run it once. Do not save real addresses in the repository. This creates a household with exactly those two members.
9. After both accounts can sign in, disable new user sign-ups in **Authentication → Settings → User Signups**. The app also has no account-creation link; only the two existing household members should be invited/added. Existing users can still sign in. The database RLS policies remain the protection for portfolio data.

For an existing project, rerun the latest [`supabase/schema.sql`](./supabase/schema.sql) to add or update the NPS category, asset-holder, Gold weight/purity, mutual-fund transaction fields, and private daily valuation history. Existing rows without a recorded holder are set to **Unassigned**, rather than guessing from the importing account. The next Zerodha sync uses the email returned by the connected Zerodha profile. New CAS imports use one clearly labeled email found in the statement, never the importing account; if the email is missing or ambiguous, enter the statement email in the review. Old CAS rows cannot be re-read from the database, so edit their holder or reimport the statement. Redeploy the updated `kite-sync` Edge Function and sync stocks again.

## Deploying

This repository includes a GitHub Actions workflow that publishes only the static app files to GitHub Pages whenever `main` is updated.

1. In GitHub, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.
2. Push/merge the app to `main`. In **Actions**, wait for **Deploy private OurNetWorth app** to succeed.
3. Open `https://vasanthanmuthuvel.github.io/OurNetworth/` and add that exact URL to Supabase **Authentication → URL Configuration → Redirect URLs**. Use it as the Site URL if it is your primary app URL.
4. In Supabase **Authentication → Settings → User Signups**, turn off new sign-ups after both your and your wife's accounts exist. The app only offers sign-in; keep only your two accounts in `household_members`.

The published sign-in page is publicly reachable; only signed-in members of your Supabase household can load portfolio data. The app's source and Supabase publishable key are visible in a static site by design. Supabase row-level security (RLS), not a hidden URL or private GitHub repository, protects your portfolio. Do not store portfolio values, exports, passwords, database passwords, or service-role keys in GitHub. GitHub Pages availability for a private source repository depends on your GitHub plan; if GitHub requires an upgrade, either upgrade or publish this app from a separate public repository containing only the static app files. Data remains protected by Supabase RLS.

## Moving an existing portfolio

Before switching from the device-only version, export its entries to CSV using **Export as CSV**. After both accounts are linked to the household, choose **Import CSV** in the shared app. Import adds a copy; it does not replace existing entries. The old version started with illustrative sample values, so review the CSV before importing it.

For mutual fund statements, **Import** also accepts searchable CAS PDF files (up to 20 MB and 200 pages). PDF.js is loaded on demand from jsDelivr; the PDF is parsed in your browser and its contents are not uploaded. Password-protected PDFs prompt for their password locally. For ISIN-, code-prefixed, and recognized scheme-name CAS layouts, the app reads each scheme section through its closing unit balance, uses the section's market value, and attaches its transactions to that mutual fund. Only schemes with a positive **Closing Unit Balance** are imported; zero-balance sections are excluded. Successful SIP/ISIP entries are included, while rejection and other non-transaction lines are ignored; installment markers such as `(1/950)` are not treated as amounts or units. Scheme names are trimmed to remove registrar, advisor, demat, plan, and reinvestment details. Review the current-value and transaction summaries against the statement before importing; CAS layouts vary, and transaction rows are only attached when their scheme can be matched. Click a mutual fund with imported transactions in the portfolio table to expand its transaction dates, amounts, units, and NAV. Existing mutual-fund rows do not gain historical transactions automatically; importing adds entries rather than replacing them, so delete the old rows you are replacing before reimporting the CAS to avoid duplicate holdings. PAN/folio details, lateral-shift/switch transactions, and scheme change/load notices are ignored as holding candidates. It uses a unique email found in the PDF as the holder; if no unambiguous email is found, enter the holder email from the statement rather than the email used to sign into OurNetWorth. Fund names must be 1–60 characters and holder emails 1–254 characters to match the database constraints. Scanned/image-only PDFs are not supported. You can add or edit rows, select or deselect all candidates, and only selected rows are saved as Mutual Funds assets in the shared household. In the portfolio table, select visible Mutual Funds entries and delete them together after confirmation.

The dashboard's Mutual Fund Journey panel calculates insights locally in your browser. It shows the earliest dated SIP/ISIP transaction, ₹10 lakh MF milestones, and a line chart of annual recorded SIP/ISIP transaction totals across mutual funds from 2013 through the current year; expandable yearly totals show the amounts behind the chart. These are investment contributions, not portfolio market values or returns, and incomplete CAS transaction history can make the totals incomplete. When a transaction includes units and NAV, it is excluded from insights if its amount differs from units × NAV by more than 2%, and the dashboard flags it for review against the CAS statement. Monthly portfolio value peaks and observed milestone intervals use private daily snapshots: after you run the latest [`supabase/schema.sql`](./supabase/schema.sql), the app stores one MF value per day and updates that day's observed peak when values change. Milestone intervals and monthly highs start from that setup date; older valuations cannot be reconstructed, and snapshots use saved MF values observed while the app is open (historical NAVs are not fetched). Update holding values regularly for useful snapshots. Month-to-month changes include contributions and withdrawals, so they are not investment profit/loss. The illustrative portfolio forecast assumes 8% annual growth and continued monthly contributions equal to the average SIP/ISIP amount recorded over the last 12 months. These estimates are not financial advice or guaranteed returns; incomplete CAS history, fees, taxes, and withdrawals are not modeled. Insight amounts follow the balance-visibility toggle. Forecast targets above today's value are future estimates, not current holdings.

The dashboard uses a dark theme and shows current asset allocation as a donut chart with category bars, plus a ranked chart of your five largest individual assets. These are current-value snapshots, not historical performance data. The MF goal planner estimates time to a target using your current MF value, entered monthly SIP, and an assumed 8% annual return. This estimate runs locally, is limited to 40 years, and is not guaranteed.

Entries are periodically refreshed from the server and reloaded when the app regains focus. Use **Export as CSV** for a separate backup. Supabase stores the shared data; as with any hosted database, its project administrators/provider are within the hosting trust boundary.

For NPS, add an asset with category **NPS** and enter the current account value shown in your CRA/NPS statement or NPS app. Use separate entries for Tier I and Tier II, if you have both; record the current corpus value rather than the total contributions.

For Gold assets, enter the weight in grams and choose 24K, 22K, or 18K. The app fetches the indicative Chennai rate for each purity from [Goodreturns](https://www.goodreturns.in/gold-rates/chennai.html) in the browser, calculates the value from the selected purity's per-gram rate, and saves the grams and karat with the value. Rates are indicative and exclude GST, making charges, and jeweller-specific premiums or deductions; saved valuations are snapshots and are not refreshed automatically. Use **Refresh rate** while adding or editing a Gold entry to update the estimate. The quote request sends no portfolio data.

## Optional: connect Zerodha holdings (read-only)

The app's Zerodha connection imports long-term delivery holdings only. It does not place, change, or cancel orders. It values each holding using Zerodha's last traded (or latest close) price multiplied by settled quantity plus T+1 quantity; prices can change, so this is an estimate rather than a live portfolio valuation. MTF borrowing/loan balances and short-term positions are not imported; add those liabilities separately if applicable. A Kite access token expires at 6 AM the next day, so reconnect to Zerodha when a sync asks you to.

The API secret and access token are used only by Supabase Edge Functions and stored in service-role-only tables. Never put them in `config.js`, browser code, GitHub, or chat. The current Zerodha product page lists a free Personal API tier; check [official Kite Connect pricing](https://zerodha.com/products/api/) for current terms. Real-time streaming and historical candle data are not used by this integration.

1. In Supabase SQL Editor, run the latest [`supabase/schema.sql`](./supabase/schema.sql). It adds source tracking, protects synced holdings from manual edits, and creates the private token tables.
2. Create a Kite Connect developer app in the [Kite developer portal](https://developers.kite.trade/). Set its redirect URL to `https://YOUR_PROJECT_REF.supabase.co/functions/v1/kite-auth-callback` (use your actual Supabase project reference).
3. Install the Supabase CLI on macOS with `brew install supabase/tap/supabase`. In Terminal, from this project folder, run `supabase login`, then `supabase link --project-ref YOUR_PROJECT_REF`.
4. In the Supabase dashboard, open **Edge Functions → Secrets**. Add `KITE_API_KEY`, `KITE_API_SECRET`, and `APP_URL` (for local testing, `http://localhost:8000`). Never share or commit the secret.
5. In Terminal from this project folder, deploy `kite-auth-start`, `kite-auth-callback`, `kite-status`, and `kite-sync` using `supabase functions deploy FUNCTION_NAME`. The callback is configured for a public OAuth redirect; all other functions verify the signed-in Supabase user. Redeploy `kite-sync` after updating it to set the stock holder from the connected account.
6. Open `http://localhost:8000`, sign in to a household account, choose **Connect Zerodha**, and complete login on Zerodha's own page. Then click **Sync stocks**. Each household member can connect their own Zerodha account.

For an existing database set up before the Edge Functions could read household membership, apply this one-time fix in SQL Editor instead of rerunning the entire schema:

```sql
grant select on public.household_members to service_role;
```

Add your deployed app URL to the Supabase `APP_URL` secret and to Authentication's Redirect URLs before connecting from GitHub Pages. Redeploy after changing Edge Function secrets if the dashboard asks you to. See [Kite Connect's official login flow](https://kite.trade/docs/connect/v3/user/) and [holdings API](https://kite.trade/docs/connect/v3/portfolio/).
