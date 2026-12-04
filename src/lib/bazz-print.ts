import { z } from "zod";

export const PRINT_STATUSES = ["new", "printing", "ready", "collected"] as const;
export const STATUS_NAMES = { new: "New", printing: "Printing", ready: "Ready", collected: "Collected" };
export const MAX_PRINT_BYTES = 10 * 1024 * 1024;
export const PRINT_FILE_MESSAGE = "Choose a document, text-editor file, JPG or PNG under 10 MB.";
export const PRINT_CONTENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/rtf",
  "application/vnd.oasis.opendocument.text",
] as const;
export type PrintContentType = (typeof PRINT_CONTENT_TYPES)[number];

// Unknown extensions are treated as plain text and checked as UTF-8 before upload.
// This covers Markdown, source code, logs, CSV, JSON, XML and other editor formats.
export function printContentType(fileName: string): PrintContentType {
  const extension = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (extension === "pdf") return "application/pdf";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "png") return "image/png";
  if (extension === "doc") return "application/msword";
  if (extension === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (extension === "rtf") return "application/rtf";
  if (extension === "odt") return "application/vnd.oasis.opendocument.text";
  return "text/plain";
}

export const printOptionsSchema = z.object({
  name: z.string().trim().min(1).max(60),
  phone: z.string().trim().regex(/^\+?[\d\s()-]{7,20}$/, "Enter a phone number"),
  paperSize: z.enum(["A4", "A3"]),
  colorMode: z.enum(["bw", "color"]),
  quantity: z.number().int().min(1).max(999),
});
export const guestPrintSchema = printOptionsSchema.extend({
  printKind: z.enum(["document", "passport"]).default("document"),
  photoCount: z.number().int().min(1).max(16).optional(),
  message: z.string().trim().max(500).optional(),
  fileName: z.string().min(1).max(200),
  contentType: z.enum(PRINT_CONTENT_TYPES),
  base64: z.string().min(1, "Your file could not be read. Please choose it again.").max(Math.ceil(MAX_PRINT_BYTES / 3) * 4),
}).superRefine((data, ctx) => {
  if (printContentType(data.fileName) !== data.contentType) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "This file name does not match its file type. Please choose it again." });
  }
  if (data.printKind === "passport" && (data.contentType !== "application/pdf" || data.paperSize !== "A4" || data.colorMode !== "color" || data.quantity !== 1 || !data.photoCount)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Passport photos must be prepared as a color A4 PDF sheet." });
  }
});

export function validPrintSignature(bytes: Uint8Array, type: string): boolean {
  if (type === "application/pdf") return new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-";
  if (type === "image/jpeg") return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (type === "image/png") return [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  if (type === "text/plain") {
    if (!bytes.length || bytes.includes(0)) return false;
    try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return true; } catch { return false; }
  }
  if (type === "application/msword") return [208, 207, 17, 224, 161, 177, 26, 225].every((value, index) => bytes[index] === value);
  if (type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || type === "application/vnd.oasis.opendocument.text") return [80, 75, 3, 4].every((value, index) => bytes[index] === value);
  if (type === "application/rtf") return [123, 92, 114, 116, 102].every((value, index) => bytes[index] === value);
  return false;
}

export function customerFolder(name: string, phone: string): string {
  return `${name.normalize("NFKC").replace(/[^\p{L}\p{N} -]/gu, "").trim().slice(0, 60) || "Customer"}-${phone.replace(/\D/g, "")}`;
}
