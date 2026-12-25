# Auth and privacy

Purpose: how people sign in, who can see what, and how face data is consented to, kept and deleted.

## Sign-in
Sign-in uses an email and a 6-digit code (Supabase email OTP, not magic links). Production emails go through custom SMTP; locally they go to the Supabase CLI mail catcher (ADR-0007). Task 1.1.

## Access control
Row-level security is on for every table (ADR-0013). Members can read and write only their own groups' data. Clients can never read emails, face embeddings, face centroids or jobs, and only the worker (service role) writes them. The full list of policies is in `docs/data-model.md`.

## Face data
Face embeddings are biometric data. They are computed with InsightFace (ADR-0003), and the pretrained model is licensed for non-commercial use only. Faces are linked to a person only after that person consents ("That's me", `profiles.face_matching_consent`). Turning matching off or deleting the account deletes that person's faces, embeddings, profile centroid and attributes (task 2.5).

## Retention
All face data is kept during the friends phase. Unclaimed faces must be deleted after an event before a second group joins (ADR-0009).

## Related decisions
ADR-0003, ADR-0007, ADR-0009, ADR-0013
