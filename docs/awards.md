# Awards

Purpose: how each recap award is defined and computed, and which data it uses.

## Rules shared by all awards
To be filled in by task 3.3. Each image counts once (duplicates are excluded), users with `hidden_from_awards` are skipped, and percentage awards need at least 5 appearances.

- "Attended" (3.3) is the same set the event page shows as "Who was there": uploaders plus `event_attendees`, plus people who appear once faces are matched (ADR-0019).

## Timestamps
Night Owl and First Home use `photos.taken_at_local`. An event where fewer than 50% of photos have a time skips them (task 3.3). Photos re-shared through Instagram lose their EXIF time, so friends should upload from their phones (ADR-0016).

## Attributes
Drink, smile and sunglasses attributes come from one vision-model call per consenting person's crop (ADR-0004). Task 3.2.

## Related decisions
ADR-0004, ADR-0016
