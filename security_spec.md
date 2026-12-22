# Security Specification — Kallah-SDA (YASIR Sales App TIKRIT)

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`products`, `customers`, `invoices`, `payments`) MUST carry `ownerId == request.auth.uid` and strictly belong to `userId == request.auth.uid`.
2. Every user profile (`/users/{userId}`) and team member record (`/teamUsers/{memberId}`) MUST declare an explicit `assignedZone` (`تكريت`, `الانبار`, `ديالى`, or `كل المحافظات` exclusively for verified admins). Non-admin users cannot self-assign `'كل المحافظات'` and cannot mutate their own `assignedZone` after creation.
3. No non-admin user can read (`get`), create, update, or delete any business record—specifically **Targets** (`/targets`), **Invoices** (`/users/{userId}/invoices`), **Inventory/Products** (`/users/{userId}/products`), **Customers** (`/users/{userId}/customers`), **Payments** (`/users/{userId}/payments`), **Working Days** (`/workingDays`), or branch **Promos** (`/promos`)—unless the document's `governorate` / `zone` strictly matches the user's registered `assignedZone` in `/teamUsers/{uid}` (authoritative when present, requiring `isActive == true`) or `/users/{uid}`.
4. Users cannot create subcollection records (`products`, `customers`, `invoices`, `payments`) unless their parent `/users/{userId}` workspace document exists; invoices and payments referencing a registered customer MUST verify the customer exists and shares the exact same `zone`.
5. All document IDs (`userId`, `productId`, `customerId`, `invoiceId`, `paymentId`, `memberId`, `targetId`, `workingDaysId`, `promoId`) MUST match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
6. Timestamps `createdAt` and `updatedAt` MUST equal `request.time` on creation; `createdAt`, `ownerId`, and branch `zone` / `governorate` are immutable on update for non-admins, and `updatedAt` MUST equal `request.time` on update.
7. `invoices` have a terminal state `'cancelled'`; once cancelled, an invoice cannot be mutated (except by a verified admin).
8. Invoice `items` array is strictly bounded (`1 <= items.size() <= 40`) and validated for map structure on index 0 (`items[0] is map`).
9. Collection `list` queries are disabled (`allow list: if false`) on client-protected paths so every client read must pass single-document `allow get` evaluation against `hasAssignedZone(...)` (preventing cross-governorate scraping or stale zone reads).
10. Only email-verified (`request.auth.token.email_verified == true`) authenticated users can read or write business data.
11. Only `admin` can create/update/delete `/targets`; any target created MUST bind to an active rep in `/teamUsers` whose `assignedZone == target.governorate`.
12. Only `admin` and `data_entry` (for their own `assignedZone` only) can create or update `/workingDays` (`1 <= workingDays <= 31`).
13. Non-admin users creating invoices cannot spoof `createdByUserId` (`createdByUserId == request.auth.uid`) and cannot alter creator fields on update.
14. All `yasir_tikrit_*` server-managed collections remain default-denied to client SDKs under the global catch-all rule (`allow read, write: if false`).
15. Customer debts (`/debts/{debtId}`) are strictly isolated by `governorate` (`AssignedZone`) and hierarchy: `sales_manager` reads only their governorate's debts, `supervisor` reads only their team's debts in their governorate, `rep` reads only their own debts, and only `admin` can settle, edit, or delete debt records.
16. Rep incentives and cumulative additional targets (`/repBonuses/{bonusId}`) are strictly isolated by `governorate` (`AssignedZone`) and hierarchy (`rep` reads own, `supervisor` reads team's, `sales_manager` reads own governorate's), and only `admin` can upload or edit them.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing on User Profile**: Creating `/users/userA` with `ownerId: "userB"` -> `PERMISSION_DENIED`.
2. **Self-Assigned Zone Privilege Escalation**: A non-admin creating `/users/userA` with `assignedZone: "كل المحافظات"` or updating `assignedZone` from `"تكريت"` to `"ديالى"` -> `PERMISSION_DENIED`.
3. **Cross-Zone Inventory Access (Read/Write)**: A user with `assignedZone: "تكريت"` reading, creating, updating, or deleting `/users/userA/products/p1` with `governorate: "ديالى"` -> `PERMISSION_DENIED`.
4. **Cross-Zone Invoice Access (Read/Write)**: A user with `assignedZone: "تكريت"` reading, creating, or updating `/users/userA/invoices/inv1` with `zone: "الانبار"` -> `PERMISSION_DENIED`.
5. **Cross-Zone Target Read**: A user with `assignedZone: "ديالى"` reading `/targets/t1` where `governorate: "تكريت"` (even if `repId == request.auth.uid`) -> `PERMISSION_DENIED`.
6. **Cross-Zone Customer Reference on Invoice/Payment**: Creating an invoice in `"تكريت"` referencing a customer whose `zone` is `"ديالى"` -> `PERMISSION_DENIED`.
7. **Unverified Email Write**: Creating a product, invoice, or target when `request.auth.token.email_verified == false` -> `PERMISSION_DENIED`.
8. **Orphan Subcollection Write**: Creating `/users/{uid}/products/p1` when parent `/users/{uid}` does not exist -> `PERMISSION_DENIED`.
9. **Shadow / Ghost Field Injection**: Creating a product, invoice, or monthly target with an extra undocumented field `isVerified: true` -> `PERMISSION_DENIED` (`hasOnly` rejection).
10. **Timestamp Forgery**: Creating a target, product, or invoice with backdated `createdAt` (`Timestamp.fromDate(...)` instead of `serverTimestamp()`) -> `PERMISSION_DENIED`.
11. **Terminal State Bypass & Zone Mutation**: Updating `paidAmount`, `status`, or `zone` on an invoice whose existing `status == 'cancelled'` -> `PERMISSION_DENIED`.
12. **Blanket List Without Owner/Zone Filter**: Querying `/targets` or `/promos` without matching authorized `resource.data` constraints -> `PERMISSION_DENIED`.
