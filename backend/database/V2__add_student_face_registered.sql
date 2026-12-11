-- Run this migration once against the ai_attendance database.
-- The new flag defaults to FALSE for students whose face has not been registered.
ALTER TABLE students
    ADD COLUMN face_registered BOOLEAN NOT NULL DEFAULT FALSE;
