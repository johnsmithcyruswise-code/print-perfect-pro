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
  IF _file_name IS NULL OR char_length(_file_name) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Choose a document, text-editor file, JPG or PNG under 10 MB.';
  END IF;
  IF _content_type NOT IN (
    'application/pdf', 'image/jpeg', 'image/png', 'text/plain',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/rtf', 'application/vnd.oasis.opendocument.text'
  ) THEN
    RAISE EXCEPTION 'Choose a document, text-editor file, JPG or PNG under 10 MB.';
  END IF;
  IF NOT (
    (_content_type = 'application/pdf' AND _file_name ~* '\.pdf$') OR
    (_content_type = 'image/jpeg' AND _file_name ~* '\.jpe?g$') OR
    (_content_type = 'image/png' AND _file_name ~* '\.png$') OR
    (_content_type = 'application/msword' AND _file_name ~* '\.doc$') OR
    (_content_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' AND _file_name ~* '\.docx$') OR
    (_content_type = 'application/rtf' AND _file_name ~* '\.rtf$') OR
    (_content_type = 'application/vnd.oasis.opendocument.text' AND _file_name ~* '\.odt$') OR
    (_content_type = 'text/plain' AND _file_name !~* '\.(pdf|jpe?g|png|docx?|rtf|odt)$')
  ) THEN
    RAISE EXCEPTION 'This file name does not match its file type. Please choose it again.';
  END IF;
  IF _base64 IS NULL OR char_length(_base64) = 0 OR char_length(_base64) > 13981016 THEN
    RAISE EXCEPTION 'Choose a document, text-editor file, JPG or PNG under 10 MB.';
  END IF;

  BEGIN
    v_bytes := decode(_base64, 'base64');
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Your file could not be read. Please choose it again.';
  END;

  IF length(v_bytes) NOT BETWEEN 1 AND 10485760 THEN
    RAISE EXCEPTION 'Choose a document, text-editor file, JPG or PNG under 10 MB.';
  END IF;
  IF _content_type = 'application/pdf' AND substring(v_bytes FROM 1 FOR 5) IS DISTINCT FROM decode('255044462D', 'hex') THEN
    RAISE EXCEPTION 'This file is not a valid PDF.';
  ELSIF _content_type = 'image/jpeg' AND (
    length(v_bytes) < 3 OR get_byte(v_bytes, 0) <> 255 OR get_byte(v_bytes, 1) <> 216 OR get_byte(v_bytes, 2) <> 255
  ) THEN
    RAISE EXCEPTION 'This file is not a valid JPG.';
  ELSIF _content_type = 'image/png' AND substring(v_bytes FROM 1 FOR 8) IS DISTINCT FROM decode('89504E470D0A1A0A', 'hex') THEN
    RAISE EXCEPTION 'This file is not a valid PNG.';
  ELSIF _content_type = 'text/plain' THEN
    IF position('\x00'::bytea IN v_bytes) > 0 THEN
      RAISE EXCEPTION 'This file is not a valid text-editor file.';
    END IF;
    BEGIN
      PERFORM convert_from(v_bytes, 'UTF8');
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'This file is not a valid UTF-8 text-editor file.';
    END;
  ELSIF _content_type = 'application/msword' AND substring(v_bytes FROM 1 FOR 8) IS DISTINCT FROM decode('D0CF11E0A1B11AE1', 'hex') THEN
    RAISE EXCEPTION 'This file is not a valid DOC.';
  ELSIF _content_type IN ('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.oasis.opendocument.text') AND substring(v_bytes FROM 1 FOR 4) IS DISTINCT FROM decode('504B0304', 'hex') THEN
    RAISE EXCEPTION 'This file is not a valid DOCX or ODT.';
  ELSIF _content_type = 'application/rtf' AND substring(v_bytes FROM 1 FOR 5) IS DISTINCT FROM decode('7B5C727466', 'hex') THEN
    RAISE EXCEPTION 'This file is not a valid RTF.';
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

REVOKE ALL ON FUNCTION public.prepare_guest_print(text, text, text, text, integer, text, integer, text, text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.prepare_guest_print(text, text, text, text, integer, text, integer, text, text, text, text) TO anon, authenticated, service_role;