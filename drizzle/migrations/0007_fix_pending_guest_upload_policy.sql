DROP POLICY IF EXISTS "Guest upload pending print files" ON storage.objects;
DROP FUNCTION IF EXISTS public.allow_guest_print_upload(text, bigint, text);

CREATE OR REPLACE FUNCTION public.allow_guest_print_upload(_file_path text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.guest_print_orders
    WHERE file_path = _file_path
      AND uploaded_at IS NULL
      AND created_at >= now() - interval '15 minutes'
  );
$function$;

REVOKE ALL ON FUNCTION public.allow_guest_print_upload(text) FROM public;
GRANT EXECUTE ON FUNCTION public.allow_guest_print_upload(text) TO anon, authenticated, service_role;

CREATE POLICY "Guest upload pending print files"
ON storage.objects
FOR INSERT
TO anon, authenticated
WITH CHECK (
  bucket_id = 'print-files'
  AND public.allow_guest_print_upload(name)
);