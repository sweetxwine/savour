# Offline and sync

Each account has its own IndexedDB database, `savour-<user id>`, removed on sign-out. It holds personal records, saved recipes, the whole curated catalogue, photos, timers and the outbox. The service worker stores the app itself, so it opens with no connection.

## Writing

A change updates memory, then writes the record and its queue entry in one IndexedDB transaction. Entries hold: operation id, entity, record id, type, changed fields, creation time, base version, attempts, next attempt, state.

Changes to the same record collapse into one entry until it has been attempted. After that it is never altered, because the server may already have it; newer changes queue behind it.

## Sending

Photos, then operations in batches of 40, then a pull of everything newer than the last cursor. The server records each operation id with its answer, so a repeat returns the same answer and changes nothing. Failures retry after 2, 4, 8 seconds and so on, up to five minutes. "Sync now" retries at once. An entry leaves the queue only when the server confirms it.

## When two devices disagree

| Record | What happens |
|---|---|
| Shopping items, lists, plans, collections, preferences | Changed fields merge. Ticking and renaming the same item both survive |
| Cooking progress | Completed steps are combined |
| Notes | Both versions are kept, and the second is marked |
| Pantry amounts | You choose, under You > Sync |
| Recipes | You choose: this device, the other, or both |
| Edited here, deleted there | The edit wins and the record returns |
| Saved twice | One bookmark remains |
| Ratings, comments, follows, publishing | Server only, no offline queue |

A refused change is shown with the reason and can be retried or discarded. It does not block other records.

## Timers

A timer stores when it started and how much time was banked, never a countdown, so it is right after sleep or a reload. Sound needs the page to be open. Browsers may delay or drop notifications for closed or locked apps, and the app says so where timers are set.
