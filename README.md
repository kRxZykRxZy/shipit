# Ship It

Ship It is an MCP-first deployment control plane for AI coding agents. Customers bring their own infrastructure (BYOC) and pay AWS, Google Cloud or their server provider directly. Ship It sells deployment automation and operations, not compute.

## Pricing (USD)

| Plan | Monthly price | Included |
|---|---:|---|
| Free | $0 | MCP deployment, one saved server, project/source management, build and runtime logs |
| Pro | $19 | Free plus automated deployment failure diagnosis, server health inspection, remote pre-deployment backups and rollback tooling, deployment history, and planned operations integrations |
| Teams | $49 (coming soon) | Planned team workspaces, RBAC, deployment approvals, client workspaces, preview environments and blue/green workflows; not currently purchasable |

All plans have unlimited projects. Paid plans have no artificial infrastructure-connection cap. No plan includes compute credits, build minutes or runtime hours. Customers pay their infrastructure provider directly.

Configure the Whop Pro variant as **$19/month**. Teams is displayed at **$49/month** but checkout is intentionally disabled until its collaboration features are implemented. The internal legacy plan identifier `studio` is retained for subscription compatibility.

## Current implementation

- MCP server for AI coding agents, with project/source management and BYOC deployment.
- AWS EC2, Google Cloud Compute Engine and generic public Linux SSH connection profiles (connect to existing VMs).
- Encrypted SSH private-key storage and SHA256 host-key pinning.
- Remote npm dependency installation, build execution, process launch and log retrieval.
- Automatic compressed pre-deployment archive on the target server.
- MCP rollback tool restores the latest pre-deployment archive and checks the app endpoint.
- `diagnose_deployment` recognises common dependency, memory, port, permissions, network and compiler failures and returns actionable remediation steps. This is deterministic log analysis, not a hosted LLM.
- `inspect_server` checks load, memory, disk, Node.js and Docker availability over SSH.
- `prepare_server` installs Node.js, npm, Caddy and curl on supported Linux distributions when the deployment user has sudo access.
- `configure_domain` adds a Caddy reverse proxy site and enables automatic HTTPS certificate issuance/renewal after DNS is pointed at the VM and ports 80/443 are reachable.
- Deployment/build history stored in the control plane.
- Whop subscriptions; cloud compute is billed directly by the customer's cloud provider.
- SQLite for local development and Supabase PostgreSQL for production.

## BYOC targets

Ship It connects to an existing VM. It does not currently create or resize AWS/GCP resources through their cloud APIs. Create the VM in your cloud account, allow SSH from the Ship It control-plane egress IP, install Node.js/npm, open the application port in your firewall, and connect it using an SSH key.

In Settings → Infrastructure connections, add:
- Provider: AWS EC2, Google Cloud VM or Custom SSH.
- Public IP/hostname, SSH port and Linux username.
- PEM private key.
- SHA256 host-key fingerprint.
- Deployment directory, application port and optional public URL.

The connection is verified before it is saved. Private keys are encrypted with `APP_ENCRYPTION_KEY` and never returned by the API. Get the host fingerprint from a trusted channel on the VM:

```sh
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256
```

Use a dedicated non-root deployment user and a restricted SSH key. The VM must be reachable from the Ship It server over SSH. Configure TLS and a reverse proxy such as Caddy or Nginx on your VM for production traffic.

## MCP tools

Endpoint: `POST https://YOUR_DOMAIN/mcp?apiKey=shipit_...`

Tools include:
- `create_project`, `list_projects`, `get_project_files`, `update_files`
- `list_connections`, `deploy_project`, `start_app`, `stop_app`, `app_status`, `app_logs`
- `build_app`, `build_status`, `diagnose_deployment`, `rollback_deployment`
- `inspect_server`, `get_usage`

For deterministic multi-server deployments, call `deploy_project` with both `projectId` and `connectionId`.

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
2. Apply migrations in order: `001_initial.sql`, `002_runtime_resources.sql` (legacy no-op), `003_byoc_connections.sql`, and `004_remove_managed_compute.sql`.
3. Set `NODE_ENV=production`, `DATABASE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and server-only `SUPABASE_DB_URL`.
4. Set `APP_URL` to the public HTTPS origin and generate a 32-byte base64 encryption key:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

5. Configure Whop Live credentials and the two monthly variants above.
6. Install, build and start:

```sh
npm install
npm run check
npm start
```

## Remaining roadmap (not represented as shipped functionality)

The current release does **not** yet provision cloud VMs through AWS/GCP APIs, manage environment secrets, run continuous background monitoring/alert delivery, create team seats/RBAC/audit trails, create preview environments, manage databases/backups, or perform blue/green deployments. Domain setup is available through Caddy on an existing VM, but DNS records must be configured by the customer. Those require additional cloud credentials, persistent data models, background workers and provider integrations. Do not advertise these as live until implemented and tested.

## Security notes

Ship It sends project source and deployment commands to the server you connect. Never commit secrets into project source. SSH host resolution blocks private/loopback targets and host fingerprints are pinned. Use a dedicated deployment user and restrict its SSH permissions.
