# Security and data boundaries

**Run the demonstration locally with synthetic data.** Anyone who can access the demo can switch to Admin. A hidden UI field or Client View is a presentation choice. Only server-side permissions restrict API access.

- Development defaults to loopback. Production startup requires protected settings unless demo mode is explicitly requested. The container override is for a port published on loopback only.
- Demo mode disables external model calls, remote plan downloads and live CRM webhooks. Leave MCP_TOKEN unset to disable the agent endpoint. A bearer token grants access to agent tools independently of browser sessions.
- Default storage is under apps/api/.data/demo-v2 or apps/api/.data/protected. A custom DATA_DIR overrides isolation. Keep separate directories, restrict filesystem access and protect backups. Existing databases are left in place. The demo does not sanitise historical records.
- Customer details, quotes, notes, audit entries and CRM payloads may persist locally. Treat generated proposals, logs, database backups and recordings as sensitive if you change the samples. Import only trusted pricing workbooks. The upload size limit does not bound decompressed workbook size.

## Protected evaluation

See [.env.example](.env.example). APP_PASSWORD requires at least 14 characters and SESSION_SECRET requires at least 32. Generate independent secrets, select the least privileged PASSWORD_ROLE and use HTTPS with the original Host header preserved. Production cookies require HTTPS. The shared password represents one role. It cannot provide independent identities or separation of duties.

Keep ENABLE_LIVE_AI, ENABLE_REMOTE_PLANS and ENABLE_LIVE_CRM disabled until you have reviewed the destinations and data permissions. Live AI can send text, documents and audio externally. Live CRM can transmit draft quotes on save, before manager approval. Use an HTTPS webhook with its own secret. Remote plan downloads refuse non-public addresses, check them again on connection and stop at 30 MB. Restrict network egress as well. The separate evaluation CLI can make paid requests with an explicit live flag and configured provider credentials.

Before hosting for multiple users, add individual authentication with per-user login throttling, tenant isolation, transactional handling of concurrent edits, restricted network egress and a retention policy. 
## Reporting

Use **Security → Report a vulnerability** on this repository. Do not open a public issue. Omit real documents, tokens and customer details from reports.
