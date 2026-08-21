---
title: User Personas
status: draft
owner: product
last_updated: 2026-08-15
source_of_truth: true
---

# User Personas

> **Status: DRAFT — these are constructed, not researched.** No user has been
> interviewed (ASM-001). Rewrite after discovery. They are here so the product has
> a consistent target, not because they are evidence.

## Sanne — owner-director (buyer, occasional user)

€3M Shopify shop, 12 staff. Runs marketing and buying; administration is the part
of the week she postpones.

- **Role:** OWNER
- **Uses:** the monthly summary and the ROI figure. Logs in rarely.
- **Buys on:** time back, and not being surprised by her accountant.
- **Kills a deal by:** not understanding the pricing, or seeing a demo with
  someone else's data.
- **Success:** she stops thinking about reconciliation.

## Mo — operations / finance lead (primary daily user)

€8M shop, 30 staff. Owns the day-to-day and lives in the exception queue.

- **Role:** OPERATOR
- **Uses:** the approval queue, every day, for a few minutes.
- **Needs:** enough context to decide in seconds — what happened, what is proposed,
  what changes if he approves.
- **Frustrated by:** another dashboard to check; exceptions with no explanation;
  having to open Shopify, Mollie and Exact in three tabs to decide one item.
- **Success:** the queue is empty by 09:15.

## Peter — external accountant (gatekeeper, veto holder)

Small practice, ~40 clients. Not the buyer. Can end the deal in one sentence.

- **Role:** ACCOUNTANT — read + approve, no ability to change connections
- **Uses:** the audit trail, at month-end and year-end.
- **Needs:** to see exactly what was booked, why, by whom, on what evidence.
- **Fears:** an automation posting nonsense at volume that he has to unpick.
- **Wins the deal by:** saying "this is fine, it's controllable".
- **Design consequence:** the approval queue and audit trail are not features for
  Peter — they are the reason the sale closes.

## Stroomlijn operator (internal)

The founder, today. Needs: connector health across tenants, failed jobs, the
ability to reproduce a customer's problem without a database connection open in
production.

## Anti-persona — who this is not for

- The tinkerer who wants to build their own workflows. The editor exists; it is
  not the product.
- The €200k/year shop. The pain is real; €750/month is not proportionate.
- The enterprise with an ERP and a finance team. Wrong product, wrong sale.
