# OneDesk CRM API

The CRM administrator makes an API key in **Admin Panel → API keys for other apps**: a name, the submodules your app
gets (for the approvals, whether it may also approve or reject), how long the key lasts, and your app's address. The key
is shown once. Ask the administrator for it in person; never put it in chat, email or code that others can read.

There are two ways, and a key can use both:

1. **The CRM sends to your app** (any app, on the internet or in the office). Give the administrator your address
   (`https://...`; plain `http://` only inside the office network). See "What the CRM sends" below.
2. **Your app asks the CRM** (office network only). See "Asking the CRM" below.

## What the CRM sends

Every ten minutes (first two minutes after the CRM starts, or at once when the administrator presses **Send now**) the
CRM sends each ticked submodule that changed since your app last took it, as a `POST` to your address with
`Content-Type: application/json` and the header `X-API-Key`. It does not follow redirects.

Before any data, it proves the connection: a test message with a **wrong** key (you must answer `401` or `403`), then
one with the right key, which you must confirm:

```
request:  { "version": 1, "source": "onedesk-crm", "type": "test", "sequence": 1764662400000, "sentAt": "...", "revision": "9f2c..." }
answer:   { "ok": true, "type": "test", "revision": "9f2c..." }          (HTTP 2xx)
```

Then one message per changed submodule:

```
request:  { "version": 1, "source": "onedesk-crm", "type": "submodule", "sequence": ..., "sentAt": "...", "revision": "<sha-256 of data>",
            "submodule": { "id": "overdue.dispute", "module": "Overdue Payments", "label": "Dispute approval", "access": "act" },
            "data": <exactly what GET /api/v1 gives for it, see the table below> }
answer:   { "ok": true, "id": "overdue.dispute", "revision": "<the same revision>" }   (HTTP 2xx)
```

Anything else (another status, no JSON, a different id or revision) counts as not taken, and that submodule is sent
again next time; the administrator sees why in the Admin Panel. `sequence` only goes up: keep the highest you have
taken. Each message holds the whole submodule as it is now, so keep the latest one.

**Scores** (submodule `scores`) are sent exactly as described in `SCORES_API.md`: one message per week, month and
year with the weightage (`type: "scores"`), each confirmed with its period id and revision. Its own test message comes
first, as above.

## Asking the CRM (office network)

- Address: `http://10.192.193.14:8080/api/v1` (office network only; the CRM is not on the internet).
- Send the key in the header `X-API-Key: OdkApi...` with every request.
- Answers are JSON. Lists come as `{ "count": n, "rows": [...] }`.
- A key may expire (30 days, 90 days, 1 year) or last until it is removed. A removed or expired key gets `401`.
- `401`: no key, wrong, expired or removed. `403`: the key does not have that submodule (or may only read it).
  `404`: no such path. `400`: the request cannot be done (e.g. already approved).

## What the key may do

`GET /api/v1/me` shows the key's name, when it expires, and its submodules with their paths.

| Submodule (Admin Panel) | Path | Can act |
|---|---|---|
| Active Payments: Invoices | `GET /active-payments/invoices` | |
| Active Payments: Follow-ups | `GET /active-payments/followups` | |
| Overdue Payments: Customers | `GET /overdue/customers` | |
| Overdue Payments: Follow-ups | `GET /overdue/followups` | |
| Overdue Payments: Dispute approval | `GET /approvals?kind=dispute` | approve / reject |
| Overdue Payments: No follow-up approval | `GET /approvals?kind=no_followup` | approve / reject |
| Overdue Payments: Export client approval | `GET /approvals?kind=export` | approve / reject |
| Overdue Payments: Bankrupt approval | `GET /approvals?kind=bankrupt` | approve / reject |
| Ready for Dispatch: Lines | `GET /rfd/lines` (with the set-aside `marks`) | |
| Ready for Dispatch: Set-aside approval | `GET /approvals?kind=rfd` | approve / reject |
| Quotation Follow-up | `GET /quotations` | |
| Flexo Quotation: Rate sheets and rates | `GET /flexo` | |
| Pre Sales Analysis | `GET /pre-sales` (customers, order lines, follow-ups) | |
| Service: Records | `GET /service/records` (with the targets) | |
| Service: Customer updates | `GET /service/customer-updates` (open jobs: RFD and Due dates) | |
| Self Leads | `GET /self-leads` | |
| Robi tasks: Daily plans | `GET /robi/plans?from=2026-12-01&to=2026-12-31` | |
| Robi tasks: Proof checks | `GET /robi/proofs` (no pictures) | |
| Scores: Final score and weightage | `GET /scores?kind=week` (`week`, `month` or `year`; `count` periods) | |
| Staff list | `GET /staff` (no passwords) | |

`GET /approvals` lists the requests of every approval the key has; add `status=pending`, `approved` or `rejected`, and
`kind=` as above.

## Approving and rejecting

Only with a key that has that approval as **Read + approve**:

```
POST /api/v1/approvals/{id}/approve
POST /api/v1/approvals/{id}/reject        body: { "note": "why, up to 500 characters" }
```

It does exactly what the team leader's Approve does in the CRM: the customer (or RFD line) is set aside in the
coordinator's name with their reason, and the request shows "API key: <key name>" as who approved it. A request
that is no longer pending gets `400`.

## Example

```
curl -H "X-API-Key: OdkApi..." http://10.192.193.14:8080/api/v1/approvals?kind=dispute&status=pending
curl -X POST -H "X-API-Key: OdkApi..." -H "Content-Type: application/json" -d "{}" http://10.192.193.14:8080/api/v1/approvals/decision-123/approve
```
