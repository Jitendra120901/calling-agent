# Calling Agent

Outbound AI calling system: dials a list of phone numbers, holds the
conversation through an ElevenLabs Conversational AI agent over Twilio,
and stores a summary + transcript of every call.

Stack: NestJS, PostgreSQL (TypeORM), Redis + BullMQ (call dispatch queue),
Twilio (telephony), ElevenLabs Conversational AI.

Scope note: scaffolded for **Indian mobile numbers via Twilio**. Before
calling real numbers, confirm your Twilio account/number is approved for
the volume and destinations you intend, and review India's DLT/TRAI/DND
requirements — see "Compliance" below.

## 1. One-time setup outside this codebase

These steps happen in the ElevenLabs and Twilio dashboards — there's no
API call that does this part for you.

1. **ElevenLabs account** — sign up at elevenlabs.io, open
   **Conversational AI → Agents**, create an agent, pick a voice, and set
   its system prompt + first message. Test it in the dashboard's
   simulator before connecting telephony.
2. **Twilio account** — buy a number capable of calling Indian mobiles
   outbound (or verify a caller ID), and note the Account SID / Auth
   Token.
3. **Connect Twilio to ElevenLabs** — in ElevenLabs, go to
   **Conversational AI → Phone Numbers**, import the Twilio number using
   its SID/Auth Token, and assign it to your agent. This gives you an
   **agent_phone_number_id** — copy it.
4. **Post-call webhook** — in **Conversational AI → Settings → Webhooks**,
   add a webhook pointing at
   `https://<your-deployed-host>/webhooks/elevenlabs/post-call`, enable
   the "post-call transcription" event, and copy the **signing secret**
   it generates (this is `ELEVENLABS_WEBHOOK_SECRET`). The webhook won't
   be reachable from ElevenLabs until this app is deployed somewhere
   public (or tunneled, e.g. with `ngrok http 3000` during local testing).
5. **Post-call analysis** — still in the agent's settings, enable
   "Summary" (and any extra analysis fields you want, e.g. callback
   requested) so the webhook payload includes `analysis.transcript_summary`.

You now have: an **agent_id**, an **agent_phone_number_id**, an
**API key** (Profile → API Keys), and a **webhook secret**.

## 2. Install and run locally

```bash
npm install
cp .env.example .env    # fill in the 4 ElevenLabs values above
docker compose up -d    # starts Postgres + Redis (or point DB_*/REDIS_* at your own)
npm run migration:run
npm run start:dev
```

The API listens on `http://localhost:3000`. The BullMQ worker that
actually dials out runs **inside this same process** (see
`src/queue/call-dispatch.processor.ts`) — no separate worker process to
start for local dev. For production, see "Running the worker separately"
below.

## 3. Get one call working end-to-end before bulk calling

```bash
# 1. Add yourself as a contact
curl -X POST localhost:3000/contacts \
  -H 'Content-Type: application/json' \
  -d '{"name":"Test User","phoneNumber":"+91XXXXXXXXXX"}'

# 2. Create a campaign pointing at your agent
curl -X POST localhost:3000/campaigns \
  -H 'Content-Type: application/json' \
  -d '{"name":"Smoke test","agentId":"<your agent_id>","agentPhoneNumberId":"<your agent_phone_number_id>"}'

# 3. Enroll your contact (use the campaign id and contact id from steps 1-2)
curl -X POST localhost:3000/campaigns/<campaignId>/contacts \
  -H 'Content-Type: application/json' \
  -d '{"contactIds":["<contactId>"]}'

# 4. Start the campaign — this enqueues the call, the worker dials it within seconds
curl -X POST localhost:3000/campaigns/<campaignId>/start

# 5. Check progress / transcript + summary once ElevenLabs posts the webhook
curl localhost:3000/calls?campaignId=<campaignId>
```

Only move to bulk calling (CSV import + `all: true` enrollment) once this
works reliably and you've confirmed the webhook is actually reaching you
(check `/calls/:id` for a populated `summary`/`transcript`).

## 4. Bulk calling a contact list

```bash
# CSV must have headers: name,phone_number (phone_number in E.164, e.g. +91XXXXXXXXXX)
curl -X POST localhost:3000/contacts/import -F file=@contacts.csv

curl -X POST localhost:3000/campaigns/<campaignId>/contacts \
  -H 'Content-Type: application/json' -d '{"all": true}'

curl -X POST localhost:3000/campaigns/<campaignId>/start
```

Call throughput is controlled by `CALL_DISPATCH_CONCURRENCY` (default 2)
in `.env` — that's how many calls this process will have in flight at
once, shared across every running campaign. Raise it gradually; it's
also your main cost/rate-limit lever.

To stop mid-run: `POST /campaigns/:id/pause`. Already-dispatched calls
finish normally; calls still sitting in the queue are skipped and stay
`queued` until you start the campaign again.

## 5. API reference

| Method | Path | Purpose |
|---|---|---|
| POST | `/contacts` | Add one contact |
| POST | `/contacts/import` | Bulk-import contacts from CSV (`file` field) |
| GET | `/contacts` | List contacts (`?doNotCall=true` to filter) |
| POST | `/contacts/opt-out` | Mark a phone number do-not-call |
| POST | `/campaigns` | Create a campaign |
| GET | `/campaigns` | List campaigns |
| GET | `/campaigns/:id` | Campaign details + call-status counts |
| POST | `/campaigns/:id/contacts` | Enroll contacts (`contactIds: [...]` or `all: true`) |
| POST | `/campaigns/:id/start` | Enqueue every queued call for dialing |
| POST | `/campaigns/:id/pause` | Stop dispatching new calls |
| GET | `/calls?campaignId=&status=` | List call attempts |
| GET | `/calls/:id` | Call detail: transcript, summary, status |
| POST | `/webhooks/elevenlabs/post-call` | ElevenLabs calls this — not for manual use |

## 6. Running the worker separately in production

The worker (`CallDispatchProcessor`) currently runs inside the same Nest
process as the HTTP API. That's fine at low volume. If you outgrow it,
split them into two processes that both import `AppModule` (or a trimmed
module with just `QueueModule` for the worker) and run them under
something like `pm2` or `supervisor`, the same way you'd run any BullMQ
worker — the queue and DB are the shared state, so either process can
restart independently.

## 7. Compliance (India)

Before running a real campaign against Indian mobile numbers:

- Confirm you have a lawful basis/consent to call each number, and record
  it — `contacts.consentStatus` is there for this but you still need a
  real consent-capture flow upstream of this system.
- Respect DND/NCPR registrations and any DLT requirements that apply to
  your calls' purpose (promotional vs. transactional vs. service calls
  are treated differently).
- Always provide an opt-out, and make sure anything resembling "stop
  calling me" during a conversation gets fed back into
  `POST /contacts/opt-out` (wire this up from your agent's post-call
  analysis once you've configured an "opted out" extraction field in
  ElevenLabs).
- This scaffold does not implement calling-hour restrictions — add that
  check in `CampaignsService.start` / the processor before relying on it.

None of the above is legal advice; check current TRAI/DLT rules and your
Twilio contract before launching.

## 8. Known gaps / things to decide before this is production-grade

- No auth on the HTTP API — add one before exposing this beyond
  localhost/your internal network.
- `CALL_DISPATCH_CONCURRENCY` is global, not per-campaign; two campaigns
  running at once share the same pool of concurrent calls.
- No automatic retry policy for `no_answer`/`busy` outcomes — Twilio call
  status isn't currently pulled in at all, only ElevenLabs' conversation
  status. If you need busy/no-answer handling, add a Twilio status
  callback alongside the ElevenLabs webhook.
- The exact ElevenLabs outbound-call request/webhook payload shape was
  verified against their docs at the time this was written
  (`conversation_initiation_client_data.dynamic_variables`,
  `ElevenLabs-Signature: t=...,v0=...`) — re-check
  `https://elevenlabs.io/docs/conversational-ai` if calls fail with a
  schema error, since third-party API surfaces do drift.
