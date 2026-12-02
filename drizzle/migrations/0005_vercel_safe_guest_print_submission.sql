ALTER TABLE public.guest_print_orders
  ADD COLUMN IF NOT EXISTS file_size bigint,
  ADD COLUMN IF NOT EXISTS uploaded_at timestamptz;

UPDATE public.guest_print_orders AS orders
SET file_size = NULLIF(objects.metadata->>'size', '')::bigint
FROM storage.objects AS objects
WHERE orders.file_size IS NULL
  AND objects.bucket_id = 'print-files'
  AND objects.name = orders.file_path;

UPDATE public.guest_print_orders
SET uploaded_at = created_at
WHERE uploaded_at IS NULL;

ALTER TABLE public.guest_print_orders
  ADD CONSTRAINT guest_print_orders_file_size_check
  CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 10485760);

CREATE UNIQUE INDEX IF NOT EXISTS guest_print_orders_file_path_idx
  ON public.guest_print_orders (file_path);

CREATE OR REPLACE FUNCTION public.prepare_guest_print(
  _name text,
  _phone text,
  _paper_size text,
  _color_mode text,
  _quantity integer,
  _print_kind text,
  _photo_count integer,
  _message text,
  _file_name text,
  _content_type text,
  _base64 text
)
RETURNS TABLE (prepared_id uuid, prepared_number text, prepared_path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $function$
DECLARE
  v_bytes bytea;
  v_phone text;
  v_digits text;
  v_folder text;
  v_path text;
  v_id uuid;
  v_number text;
  v_count integer;
BEGIN
  IF _name IS NULL OR char_length(trim(_name)) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'Enter your name.';
  END IF;
  IF _phone IS NULL OR char_length(_phone) NOT BETWEEN 7 AND 20 OR _phone !~ '^\+?[0-9[:space:]()\-]+$' THEN
    RAISE EXCEPTION 'Enter a valid phone number.';
  END IF;
  v_digits := regexp_replace(_phone, '\D', '', 'g');
  IF char_length(v_digits) NOT BETWEEN 7 AND 15 THEN
    RAISE EXCEPTION 'Enter a valid phone number.';
  END IF;
  v_phone := regexp_replace(_phone, '[^0-9+]', '', 'g');
  IF _paper_size NOT IN ('A4', 'A3') OR _color_mode NOT IN ('bw', 'color') OR _quantity NOT BETWEEN 1 AND 999 THEN
    RAISE EXCEPTION 'Check your print options.';
  END IF;
  IF _print_kind NOT IN ('document', 'passport') THEN
    RAISE EXCEPTION 'Check your print options.';
  END IF;
  IF _photo_count IS NOT NULL AND _photo_count NOT BETWEEN 1 AND 16 THEN
    RAISE EXCEPTION 'Check the number of passport photos.';
  END IF;
  IF _print_kind = 'passport' AND (
    _content_type IS DISTINCT FROM 'application/pdf' OR
    _paper_size IS DISTINCT FROM 'A4' OR
    _color_mode IS DISTINCT FROM 'color' OR
    _quantity IS DISTINCT FROM 1 OR
    _photo_count IS NULL
  ) THEN
    RAISE EXCEPTION 'Passport photos must be prepared as a color A4 PDF sheet.';
  END IF;
  IF _message IS NOT NULL AND char_length(_message) > 500 THEN
    RAISE EXCEPTION 'Your message is too long.';
  END IF;
  IF _file_name IS NULL OR char_length(_file_name) NOT BETWEEN 1 AND 200 OR _file_name !~* '\.(pdf|jpe?g|png)$' THEN
    RAISE EXCEPTION 'Choose a PDF, JPG or PNG under 10 MB.';
  END IF;
  IF _content_type NOT IN ('application/pdf', 'image/jpeg', 'image/png') THEN
    RAISE EXCEPTION 'Choose a PDF, JPG or PNG under 10 MB.';
  END IF;
  IF _base64 IS NULL OR char_length(_base64) = 0 OR char_length(_base64) > 13981016 THEN
    RAISE EXCEPTION 'Choose a PDF, JPG or PNG under 10 MB.';
  END IF;

  BEGIN
    v_bytes := decode(_base64, 'base64');
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Your file could not be read. Please choose it again.';
  END;

  IF length(v_bytes) NOT BETWEEN 1 AND 10485760 THEN
    RAISE EXCEPTION 'Choose a PDF, JPG or PNG under 10 MB.';
  END IF;
  IF _content_type = 'application/pdf' AND substring(v_bytes FROM 1 FOR 5) IS DISTINCT FROM decode('255044462D', 'hex') THEN
    RAISE EXCEPTION 'This file is not a valid PDF.';
  ELSIF _content_type = 'image/jpeg' AND (
    length(v_bytes) < 3 OR get_byte(v_bytes, 0) <> 255 OR get_byte(v_bytes, 1) <> 216 OR get_byte(v_bytes, 2) <> 255
  ) THEN
    RAISE EXCEPTION 'This file is not a valid JPG.';
  ELSIF _content_type = 'image/png' AND substring(v_bytes FROM 1 FOR 8) IS DISTINCT FROM decode('89504E470D0A1A0A', 'hex') THEN
    RAISE EXCEPTION 'This file is not a valid PNG.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_phone, 0));
  SELECT count(*) INTO v_count
  FROM public.guest_print_orders
  WHERE customer_phone = v_phone
    AND created_at >= now() - interval '1 minute';
  IF v_count >= 5 THEN
    RAISE EXCEPTION 'Please wait a minute before sending another file.';
  END IF;

  v_folder := left(trim(regexp_replace(_name, '[^[:alnum:] -]', '', 'g')), 60);
  IF v_folder = '' THEN
    v_folder := 'Customer';
  END IF;
  v_path := 'customers/' || v_folder || '-' || v_digits || '/' || gen_random_uuid()::text || '/' || regexp_replace(_file_name, '[^A-Za-z0-9_.-]', '_', 'g');

  INSERT INTO public.guest_print_orders (
    customer_name, customer_phone, file_name, file_path, content_type,
    paper_size, color_mode, quantity, message, print_kind, photo_count,
    file_size, uploaded_at
  ) VALUES (
    trim(_name), v_phone, _file_name, v_path, _content_type,
    _paper_size, _color_mode, _quantity, nullif(trim(_message), ''), _print_kind,
    CASE WHEN _print_kind = 'passport' THEN _photo_count ELSE NULL END,
    length(v_bytes), NULL
  )
  RETURNING id, order_number, file_path INTO v_id, v_number, v_path;

  prepared_id := v_id;
  prepared_number := v_number;
  prepared_path := v_path;
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.allow_guest_print_upload(
  _file_path text,
  _file_size bigint,
  _content_type text
)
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
      AND file_size = _file_size
      AND content_type = _content_type
      AND uploaded_at IS NULL
      AND created_at >= now() - interval '15 minutes'
  );
$function$;

CREATE OR REPLACE FUNCTION public.complete_guest_print(_order_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $function$
DECLARE
  v_order public.guest_print_orders%ROWTYPE;
  v_size bigint;
  v_type text;
BEGIN
  SELECT * INTO v_order
  FROM public.guest_print_orders
  WHERE id = _order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This print order could not be found. Please try again.';
  END IF;
  IF v_order.uploaded_at IS NOT NULL THEN
    RETURN v_order.order_number;
  END IF;
  IF v_order.created_at < now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'This upload expired. Please send the file again.';
  END IF;

  SELECT NULLIF(objects.metadata->>'size', '')::bigint, objects.metadata->>'mimetype'
  INTO v_size, v_type
  FROM storage.objects AS objects
  WHERE objects.bucket_id = 'print-files'
    AND objects.name = v_order.file_path
  ORDER BY objects.created_at DESC
  LIMIT 1;
  IF NOT FOUND OR v_size IS DISTINCT FROM v_order.file_size OR v_type IS DISTINCT FROM v_order.content_type THEN
    RAISE EXCEPTION 'The file upload did not finish. Please try again.';
  END IF;

  UPDATE public.guest_print_orders
  SET uploaded_at = now()
  WHERE id = _order_id
    AND uploaded_at IS NULL;
  RETURN v_order.order_number;
END;
$function$;

REVOKE ALL ON FUNCTION public.prepare_guest_print(text, text, text, text, integer, text, integer, text, text, text, text) FROM public;
REVOKE ALL ON FUNCTION public.allow_guest_print_upload(text, bigint, text) FROM public;
REVOKE ALL ON FUNCTION public.complete_guest_print(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.prepare_guest_print(text, text, text, text, integer, text, integer, text, text, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.allow_guest_print_upload(text, bigint, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.complete_guest_print(uuid) TO anon, authenticated, service_role;

CREATE POLICY "Guest upload pending print files"
ON storage.objects
FOR INSERT
TO anon
WITH CHECK (
  bucket_id = 'print-files'
  AND public.allow_guest_print_upload(
    name,
    NULLIF(metadata->>'size', '')::bigint,
    metadata->>'mimetype'
  )
);

COMMENT ON COLUMN public.guest_print_orders.file_size IS 'Validated byte size of the customer file; required for new guest uploads.';
COMMENT ON COLUMN public.guest_print_orders.uploaded_at IS 'Set only after the exact private file has finished uploading; staff lists exclude pending uploads.';