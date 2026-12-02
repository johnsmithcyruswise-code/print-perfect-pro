DROP POLICY IF EXISTS "Guest upload pending print files" ON storage.objects;

CREATE POLICY "Guest upload pending print files"
ON storage.objects
FOR INSERT
TO anon, authenticated
WITH CHECK (
  bucket_id = 'print-files'
  AND public.allow_guest_print_upload(
    name,
    NULLIF(metadata->>'size', '')::bigint,
    metadata->>'mimetype'
  )
);