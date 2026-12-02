# Taking scores from OneDesk CRM

For the developer of the app that works out the final score.

OneDesk CRM **sends** each person's scores and weights to your app. You add CAPA and FMS and work out the final score. The CRM runs on the office network, so your app cannot call it, and the CRM reads nothing from your app.

`scores-receiver-example.mjs` is a small working version of everything below. The CRM's tests run against it.

## What you build

One HTTPS address that takes `POST` requests, for example `https://your-app.example.com/api/crm-scores`.

1. **Use HTTPS with a valid certificate.** Give the final address. The CRM does not follow redirects.
2. **Check the `X-API-Key` header first**, before you read the body. If it is missing or wrong, answer `401` and save nothing. Keep the key in a server secret, never in browser code or Git, and compare it in constant time.
3. **Check the message**, then save the whole period in one database transaction.
4. **Reply only after it is saved**, within 20 seconds, in exactly the form below.
5. Allow a body of up to 2 MB. Do not put a login page, CAPTCHA or bot check in front of this address.

**The CRM makes the API key.** The OneDesk administrator creates it in **Admin Panel → API keys for other apps**, with the **Scores** submodule ticked (since 2 Dec 2026; other submodules can be ticked too, see `API_KEYS.md`). It is shown only once, starts with `OdkApi`, and has letters and numbers only. The administrator gives it to you in person or through a password manager, not by chat or email. Put it in your app, then send your address so the administrator can save it on that key. The CRM does not need a restart.

## When messages arrive

- **The connection check** runs before the first send after the CRM starts, after the key or address changes, and on the next try after any failure. It sends two messages with `"type": "test"`: one with a deliberately wrong key and one with the real key. **You must answer `401` to the wrong key**, or no scores are sent. Do not block the sender for this. Test messages have no scores, so never save them.
- **Scores** are checked every 10 minutes. One message holds one whole week, month or year, and is sent only if something in it has changed.
- If your app is down or does not confirm a message, the CRM tries again every 10 minutes. Nothing is lost.

## Replies

| Message | Reply after success (HTTP 200, JSON) |
|---|---|
| `"type": "test"` | `{"ok": true, "type": "test", "revision": "<the message's revision>"}` |
| `"type": "scores"` | `{"ok": true, "id": "<period.id>", "revision": "<the message's revision>"}` |

Any other reply means "not saved", including a `200` with other content, so the message is sent again.

| Problem | Answer |
|---|---|
| Missing or wrong key | `401` |
| Not JSON, or an unknown `version` or `type` | `400` |
| The figures do not pass the checks below | `422` |
| A lower `sequence` than the one saved for this period | `409` |
| Your database or app failed | `500` or `503` |

## A scores message

The name and numbers are made up.

```json
{
  "version": 1,
  "source": "onedesk-crm",
  "type": "scores",
  "sequence": 1796201400000,
  "sentAt": "2026-12-01T08:30:00.000Z",
  "revision": "5f0c…64 characters…9a",
  "period": {
    "id": "week:2026-11-28",
    "kind": "week",
    "key": "2026-11-28",
    "start": "2026-11-28",
    "end": "2026-12-04",
    "status": "open",
    "lockedAt": null
  },
  "people": [
    {
      "employeeCode": "GP3.0000",
      "crmId": "coord-0",
      "name": "Example Person",
      "team": "GP3",
      "plan": { "id": "gp3", "name": "GP3 team", "type": "weighted", "deductionPerCapa": null },
      "items": [
        { "item": "kpi",         "label": "Overdue Scoring – Regular", "group": "Performance", "weight": 15, "status": "scored",   "score": 60,   "minusScore": -40,  "countedScore": 60,   "points": 9 },
        { "item": "kpi_dispute", "label": "Overdue Scoring – Dispute", "group": "Performance", "weight": 5,  "status": "no_score", "score": null, "minusScore": null, "countedScore": 0,    "points": 0 },
        { "item": "self_leads",  "label": "Self Leads",                "group": "Performance", "weight": 20, "status": "scored",   "score": 30,   "minusScore": -70,  "countedScore": 30,   "points": 6 },
        { "item": "service",     "label": "Service",                   "group": "Follow-up",   "weight": 10, "status": "scored",   "score": 80,   "minusScore": -20,  "countedScore": 80,   "points": 8 },
        { "item": "quotations",  "label": "Quotations",                "group": "Follow-up",   "weight": 10, "status": "scored",   "score": 50,   "minusScore": -50,  "countedScore": 50,   "points": 5 },
        { "item": "robi",        "label": "Robi tasks",                "group": "Follow-up",   "weight": 10, "status": "scored",   "score": 75,   "minusScore": -25,  "countedScore": 75,   "points": 7.5 },
        { "item": "fms",         "label": "FMS",                       "group": "FMS",         "weight": 20, "status": "external", "score": null, "minusScore": null, "countedScore": null, "points": null },
        { "item": "capa",        "label": "CAPA",                      "group": "CAPA",        "weight": 10, "status": "external", "score": null, "minusScore": null, "countedScore": null, "points": null }
      ],
      "crmWeight": 70,
      "externalWeight": 30,
      "crmPoints": 35.5,
      "checkScore": 35.5
    }
  ]
}
```

### Period

| Field | Meaning |
|---|---|
| `id` | The period's unique id: `week:2026-11-28` (its Saturday), `month:2026-12` or `year:2027`. **Use it as your key.** |
| `start`, `end` | The first and last day, both included. A week runs **Saturday to Friday**. Dates are Indian dates, with no time zone to convert. |
| `status` | `open`: the scores can still change, so show them as **not final**. `locked`: final. |
| `lockedAt` | When it was locked (UTC). The administrator can work out a locked period again. You then get new scores with a new `lockedAt`, which **replace** the old ones. |

Only periods that start on or after the weightage's first day (28 Nov 2026) are sent, because earlier periods have no single weighted final score. The first month is December 2026 and the first year is 2027. The CRM works out each month and year itself, so **do not average the weeks or months**.

### Person

| Field | Meaning |
|---|---|
| `employeeCode` | The GPP User Master code. **Match people by this**, never by name. If it is `null`, do not guess who the person is. Show the problem to your administrator. |
| `crmId` | The CRM account id. It is unique within a message. |
| `name`, `team` | To show only. They can change. |
| `plan` | The weights this person is scored by. They can differ by person and by period, so **use the weights in the message** and do not keep your own copy. |

### Item

| Field | Meaning |
|---|---|
| `item` | `robi`, `kpi`, `kpi_dispute`, `quotations`, `service` or `self_leads` from the CRM, or `capa` or `fms` from you. |
| `weight` | Its share of the final score, in percent. A weighted plan's weights add up to 100. |
| `score` | Out of 100, and not rounded. **Higher is better.** Quotations can be above 100, so do not cap it. |
| `minusScore` | The company's minus scoring (`score − 100`), rounded to two decimals. **For display only. Never calculate with it.** |
| `countedScore` | **The score to calculate with**: 0 for `no_score` and `switched_off`, and `null` for `external`. |
| `points` | `weight × countedScore ÷ 100`, not rounded. |

| `status` | Meaning |
|---|---|
| `scored` | There is a score. It can be 0. |
| `no_score` | There was nothing to score. It counts as 0. Do not share its weight among the other items. |
| `switched_off` | This part of the CRM is off for this person. It counts as 0 in the same way. |
| `external` | CAPA or FMS: **your app supplies this score**. `null` does not mean 0. |

## The final score

**Weighted plan** (`plan.type` is `weighted`). Your CAPA and FMS scores must be out of 100, where 100 is best:

```
final = crmPoints + the sum of (weight × your score ÷ 100) for every external item
```

Round only at the end, to one decimal. In JavaScript, use `Math.round(final * 10) / 10`. Not every plan has the same external items, so use the ones in the message.

In the example, with FMS 90 and CAPA 80: 35.5 + (20 × 90 ÷ 100) + (10 × 80 ÷ 100) = **61.5**. In minus scoring, that is 61.5 − 100 = **−38.5**.

**CAPA deduction plan** (`plan.type` is `capa_deduction`, and `items` is empty):

```
final = 100 − deductionPerCapa × the number of CAPAs assigned in the period, but never below 0
```

If a CAPA or FMS score (or the CAPA count) is missing, show the final score as **waiting**. Do not use 0 unless the manager makes that the rule. `checkScore` is **not** the final score.

## Check each message before saving it

1. `version` is 1, `source` is `onedesk-crm`, and `period.id` is `kind:key`.
2. No `crmId` appears twice, and no `employeeCode` that has a value appears twice.
3. For each person on a weighted plan:
   - the weights add up to 100;
   - each CRM item's `points` is `weight × countedScore ÷ 100`;
   - the points add up to `crmPoints`;
   - `crmPoints` rounded to one decimal is **exactly `checkScore`**. This is the CRM's own final score with CAPA and FMS as 0, so a difference means the figures did not arrive correctly.
4. Allow a difference of 0.000001 in the first three sums, because the numbers are not rounded. Store them as double-precision or with at least 10 decimals.

## Saving messages

- Keep one saved message for each `period.id`. If the new `sequence` is **lower** than the saved one, answer `409`. If it is the same or higher, save the new message and reply.
- **Replace the whole period.** Someone who is missing from the new message has been removed from that period.
- The same message can arrive twice if your reply was lost. Saving it again must not create duplicates.
- Do the `sequence` check and the save in one transaction, so two requests at the same time cannot put older scores back.
- Work out that period's final scores again whenever its message, CAPA or FMS changes.
- Do not write the key, or a whole message, to your logs.

## Before going live

- [ ] No key and a wrong key both get `401`.
- [ ] A test message is confirmed and not saved.
- [ ] A scores message is saved and the reply repeats its `id` and `revision`.
- [ ] Sending it twice makes no duplicates, and a lower `sequence` gets `409`.
- [ ] A changed number gets `422`.
- [ ] The example above gives 61.5 (−38.5) with FMS 90 and CAPA 80, and "waiting" without them.
- [ ] Open periods are shown as not final.
- [ ] The CRM's **Admin Panel → API keys for other apps** says **Working** for your key.
- [ ] For at least three people, with CAPA and FMS as 0, your result is the same as the CRM's Final score page.

## Changing the key

The administrator chooses **Create a new key** in the CRM and gives you the new one. The CRM stops using the old key at once. Until your app has the new key it answers `401`, so the CRM waits, then sends everything that changed. If the key is lost or may have leaked, the administrator must create a new one straight away. **Remove** stops all sending.
