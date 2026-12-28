# Ship It

Ship It hosts customer applications in disposable Daytona sandboxes. Source files and account metadata live in the Ship It control plane; execution sandboxes are deleted when stopped or after five minutes without incoming app traffic.

## Features

- React dashboard for projects, source editing, runtime actions, logs and usage.
- Up to 100 globally active Daytona app sandboxes (configurable below 100).
- Independent sandbox per running application; compute is tiered: Free 1 vCPU/1 GiB, Pro 2 vCPU/4 GiB, Studio 4 vCPU/8 GiB.
- Five-minute inactivity shutdown, with app traffic passed through the Ship It proxy.
- Separate ephemeral build worker configured for 4 vCPU, 8 GiB RAM and 10 GiB disk.
- Monthly build-minute quotas: Free 60, Pro 300, Studio 900 (environment-configurable).
- Whop checkout configurations, cancellation and signed membership webhooks.
- MCP JSON-RPC/Streamable HTTP endpoint with per-user API keys and project/runtime tools.
- SQLite for local development; Supabase PostgreSQL for production.
- Supabase Auth magic-link sign-in in production; local development identity without a login provider.

## Local development

Requirements: Node.js 22.5 or newer.

~~~sh
cp .env.example .env
npm install
npm run dev
~~~

Open http://localhost:5173. Local mode uses SQLite at ./data/shipit.db and a development identity. Daytona actions require DAYTONA_API_KEY; without it the UI and database work, but starting/building an app returns a clear runtime configuration error.

To test checkout while developing, use Whop Sandbox credentials. When WHOP_API_BASE is blank or unset, local mode selects https://sandbox-api.whop.com/api/v1. Never put a Live API key in a development environment.

## Production setup

1. Create a Supabase project and enable Email OTP/magic links in Supabase Auth.
2. Apply server/src/db/migrations/001_initial.sql and then server/src/db/migrations/002_runtime_resources.sql to the project's PostgreSQL database.
3. Set NODE_ENV=production, DATABASE_DRIVER=supabase, SUPABASE_URL, SUPABASE_ANON_KEY and the server-only SUPABASE_DB_URL connection string. Use the database connection string from Supabase Settings → Database. Do not expose it to browser code.
4. Set APP_URL to your public HTTPS origin and generate APP_ENCRYPTION_KEY with:

~~~sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
~~~

5. Set DAYTONA_API_KEY. Set DAYTONA_TARGET only when your Daytona account requires a specific target. Configure the active-runtime limit and resource sizes with DAYTONA_* variables.
6. Configure Whop Live credentials: WHOP_API_KEY, WHOP_ACCOUNT_ID, WHOP_VARIANT_ID_PRO, WHOP_VARIANT_ID_STUDIO and WHOP_WEBHOOK_SECRET. The API key needs checkout_configuration:create and member:manage permissions. The secret must be the exact ws_... value shown by Whop. Production defaults to https://api.whop.com/api/v1.
7. Create a Whop webhook pointed at https://YOUR_DOMAIN/api/billing/webhook and subscribe to membership.updated (it also covers activation and deactivation). Enable member:basic:read, member:email:read and webhook_receive:memberships on the webhook. A paid plan is granted only after the signed webhook is verified and membership metadata maps back to a Ship It account.
8. Install, build and start:

~~~sh
npm install
npm run build
npm start
~~~

The Node process serves the API and built React dashboard from the same origin. Use a reverse proxy with HTTPS in production. Never log query strings on /mcp because query-string API keys are accepted for MCP client compatibility.

## Runtime and idle behaviour

Every running project gets one Daytona sandbox. Its public app route is https://YOUR_DOMAIN/app/<opaque-token>. The opaque token is random and only its hash is used for database lookup. The Daytona preview URL and access token are never returned to the browser.

Incoming app requests go through the Ship It reverse proxy. A background reaper runs every 30 seconds and stops/deletes apps after DAYTONA_IDLE_MINUTES (default five minutes). Project source remains in Ship It storage; a later start recreates the sandbox and restores the files.

At most 100 app sandboxes are active at once by default. The build worker is separate and permits one build at a time. Builds are metered by elapsed execution seconds and counted against each user's monthly allowance. Runtime and build sandboxes are deleted after use.

## MCP

Endpoint: POST https://YOUR_DOMAIN/mcp?apiKey=shipit_...

Preferred authentication is Authorization: Bearer shipit_.... Query parameter authentication is also supported for MCP clients that cannot set custom headers. Create and revoke keys in Settings → MCP API keys. The raw key is returned once; only SHA-256 hashes are stored.

Tools: create_project, list_projects, get_project_files, update_files, start_app, stop_app, app_status, app_logs, build_app, build_status, get_usage.

The server implements stateless JSON-RPC over HTTP. Each API key is limited to 120 requests/minute per server process.

## Configuration

All variables are documented in .env.example.

| Variable | Default | Meaning |
|---|---:|---|
| DAYTONA_MAX_ACTIVE_APPS | 100 | Maximum concurrent running app sandboxes (hard maximum 100) |
| DAYTONA_IDLE_MINUTES | 5 | Minutes since last proxy request before app stops |
| DAYTONA_BUILD_CPU | 4 | CPU requested by the build sandbox |
| DAYTONA_BUILD_MEMORY_GB | 8 | RAM requested by the build sandbox |
| WHOP_FREE_BUILD_MINUTES | 60 | Free monthly build allowance |
| WHOP_PRO_BUILD_MINUTES | 300 | Pro monthly build allowance |
| WHOP_STUDIO_BUILD_MINUTES | 900 | Studio monthly build allowance |

npm run check performs type checking, server tests and the production build.
