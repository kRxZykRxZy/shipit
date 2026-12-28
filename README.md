# Ship It

Ship It is an MCP-first deployment control plane. It does not host applications, rent compute, create cloud instances or charge for CPU/RAM/build minutes. Customers bring infrastructure they own and pay AWS, Google Cloud or their server provider directly.

## BYOC targets

- AWS EC2 Linux instances (connect over SSH).
- Google Cloud Compute Engine Linux VMs (connect over SSH).
- Any public Linux server with SSH access.
- One or more saved infrastructure connections per account.

Ship It connects to an existing VM. It does not currently create or resize AWS/GCP resources through their cloud APIs. Create the VM in your cloud account, allow SSH from the Ship It control-plane egress IP, install Node.js/npm, open the application port in your firewall, and connect it using an SSH key.

## What Ship It does

- MCP server for AI coding agents.
- Project/source management and deployment orchestration.
- Encrypted SSH private-key storage.
- SHA256 host-key pinning.
- Remote dependency installation, build execution, process launch and log retrieval.
- AWS, Google Cloud and generic SSH connection profiles.
- Whop subscriptions for Ship It's control-plane features; cloud compute is billed directly by the customer's cloud provider.
- SQLite for local development and Supabase PostgreSQL for production.

## Local development

Requirements: Node.js 22.5 or newer.

```sh
cp .env.example .env
npm install
npm run dev
```

Open http://localhost:5173. Development mode uses SQLite and a local development identity.

## Production setup

1. Create a Supabase project and enable Email OTP/magic links.
2. Apply migrations in order: `001_initial.sql`, `002_runtime_resources.sql` (legacy no-op), `003_byoc_connections.sql`, and `004_remove_managed_compute.sql`. Migration 002 is retained for upgrades from the former Daytona schema; new runtime CPU/RAM fields are unused.
3. Set `NODE_ENV=production`, `DATABASE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and server-only `SUPABASE_DB_URL`.
4. Set `APP_URL` to the public HTTPS origin and generate a 32-byte base64 encryption key:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

5. Configure Whop Live credentials and variants if subscriptions are enabled.
6. Install, build and start:

```sh
npm install
npm run build
npm start
```

## Connecting customer infrastructure

In Settings → Infrastructure connections, add:

- Provider: AWS EC2, Google Cloud VM or Custom SSH.
- Public IP/hostname, SSH port and Linux username.
- PEM private key.
- SHA256 host-key fingerprint.
- Deployment directory, application port and optional public URL.

The connection is verified before it is saved. Private keys are encrypted with `APP_ENCRYPTION_KEY` and never returned by the API.

Get the host fingerprint from a trusted channel on the VM, for example:

```sh
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256
```

Do not blindly trust a fingerprint received over an untrusted network. Use a dedicated deployment user and a restricted SSH key. Do not connect as root. The deployment user needs permission to write to the configured directory, run Node/npm, and manage its own application process.

The VM must be reachable from the Ship It server over SSH. Its application port must be reachable by intended visitors. Configure TLS and a reverse proxy such as Caddy or Nginx on your VM for production traffic; Ship It does not proxy or host deployed application traffic.

## MCP

Endpoint: `POST https://YOUR_DOMAIN/mcp?apiKey=shipit_...`

Tools include `create_project`, `list_projects`, `get_project_files`, `update_files`, `list_connections`, `deploy_project`, `start_app`, `stop_app`, `app_status`, `app_logs`, `build_app`, `build_status`, and `get_usage`.

For deterministic multi-server deployments, call `deploy_project` with both `projectId` and `connectionId`. The dashboard's Run action uses the first saved connection.

## Billing model

Ship It charges for its SaaS control plane, project management, MCP access and deployment orchestration. It does not include compute credits, compute hours, sandbox quotas, build-minute allowances or managed runtime capacity. Customers pay their AWS, Google Cloud or server provider directly.

## Important limitations of this BYOC release

- AWS and Google Cloud connections target existing Linux VMs over SSH; cloud API provisioning, IAM role federation, AWS Systems Manager and Google OS Login integrations are not implemented.
- Deployments currently use Node.js/npm and a persistent process on the target VM.
- Add a reverse proxy/domain/TLS on the target server for production traffic.
- Ship It sends project source to the connected server. Exclude secrets from source files; runtime environment-variable and secret management is a separate feature.
- The first dashboard deployment uses the first saved connection; MCP clients can select a connection explicitly.
