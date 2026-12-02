import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { guestPrintSchema, MAX_PRINT_BYTES, validPrintSignature } from "./bazz-print";

export type GuestPrintInput = z.input<typeof guestPrintSchema>;

function friendlyError(error: { message?: string } | null, fallback: string): Error {
  const message = error?.message ?? "";
  // Only pass through the deliberate, customer-safe messages raised by the database.
  if (/^(Enter |Check |Choose |This |Your |Passport |Please wait |The file )/.test(message)) return new Error(message);
  return new Error(fallback);
}

export async function sendGuestPrint(input: GuestPrintInput): Promise<{ orderNumber: string }> {
  const data = guestPrintSchema.parse(input);
  const bytes = Uint8Array.from(atob(data.base64), (character) => character.charCodeAt(0));
  if (bytes.length === 0 || bytes.length > MAX_PRINT_BYTES || !validPrintSignature(bytes, data.contentType)) {
    throw new Error("Choose a PDF, JPG or PNG under 10 MB.");
  }

  // Validation, rate limiting and order creation run in the backend. The browser
  // receives only a one-time path for this exact file, never read/admin access.
  const prepared = await supabase.rpc("prepare_guest_print", {
    _name: data.name,
    _phone: data.phone,
    _paper_size: data.paperSize,
    _color_mode: data.colorMode,
    _quantity: data.quantity,
    _print_kind: data.printKind,
    _photo_count: data.photoCount ?? 0,
    _message: data.message || "",
    _file_name: data.fileName,
    _content_type: data.contentType,
    _base64: data.base64,
  });
  if (prepared.error) throw friendlyError(prepared.error, "The shop is unavailable. Please try again.");
  const order = prepared.data[0];
  if (!order) throw new Error("Order could not be saved. Please try again.");

  const upload = await supabase.storage.from("print-files").upload(order.prepared_path, bytes, {
    contentType: data.contentType,
    upsert: false,
  });
  if (upload.error) throw new Error("File could not be sent. Please try again.");

  const completed = await supabase.rpc("complete_guest_print", { _order_id: order.prepared_id });
  if (completed.error || !completed.data) {
    throw friendlyError(completed.error, "The file upload did not finish. Please try again.");
  }
  return { orderNumber: completed.data };
}
