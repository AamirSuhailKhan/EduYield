# Epic 04 — Durable Background Job Queue (`pg-boss` on PostgreSQL)

**Feature Flag:** `ENABLE_PG_BOSS_QUEUE=false`  
**Contract Stub:** `DurableJobQueue`, `FeeReminderJobPayload`, `WorkflowEvalJobPayload` in `src/integrations/contracts.ts`  
**Prerequisites:** Owner approval (`Rule 7`) for `pg` + `pg-boss` dependencies and managed PostgreSQL (`DATABASE_URL`).

## Why `pg-boss`
- EduYield's persistence layer already targets PostgreSQL (`001_initial_schema.sql`, `002_remediation_tables.sql`). Using `pg-boss` leverages transactional Postgres tables (`pgboss.job`, archive/DLQ states) without introducing Redis or RabbitMQ ops overhead for initial pilot deployments.

## Scheduled & Event-Driven Workloads
1. **T-7 to T+30 Fee Reminder Evaluator (`fees.reminder.sweep`):**
   - Scheduled cron job (`pg-boss` singletonKey per institute + date window + channel) runs outside Express request threads, respects `21:00–07:59 IST` quiet hours, skips Principal Hold accounts (`holdSensitive`), and enqueues human-approved tasks or vetted messages only.
2. **Workflow Rule Evaluator (`workflows.rule.evaluate`):**
   - Replaces in-process evaluation calls with idempotent queued jobs keyed by `${instituteId}:${ruleId}:${entityId}:${bucketDate}` to prevent duplicate SLA escalation alerts across horizontal backend replicas.
3. **Retries, Backoff & Dead-Letter Queue (DLQ):**
   - Configure exponential backoff (`retryLimit: 3`, `retryBackoff: true`), inspectable DLQ (`dead_letter` state after exhaustion), and operator-visible alerts in Governance without silent job drops.
