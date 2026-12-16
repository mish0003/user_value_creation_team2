-- US-PR-10: store which photo file was used for each print job, so mixed-up orders can be traced back.
ALTER TABLE "print_jobs" ADD COLUMN "photo_file_name" TEXT;

-- Fill it in for the print jobs that already have a photo: the part of photo_url after the last "/" (NULL if nothing comes after it).
-- (rtrim removes every character that is not a "/" from the end, so its length is the position of the last "/".)
UPDATE "print_jobs"
SET "photo_file_name" = NULLIF(substr("photo_url", length(rtrim("photo_url", replace("photo_url", '/', ''))) + 1), '')
WHERE "photo_url" IS NOT NULL;
