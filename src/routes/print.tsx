import { createFileRoute, Link } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Camera, FileText, Images, ArrowLeft, ArrowRight, Check, CheckCircle2, FileUp, Loader2, Minus, Plus, Printer, UserRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ThemeToggle } from "@/components/theme-toggle";
import { sendGuestPrint } from "@/lib/bazz-submit";
import { MAX_PRINT_BYTES, PRINT_FILE_MESSAGE, printContentType, printOptionsSchema, validPrintSignature, type PrintContentType } from "@/lib/bazz-print";
import { BazzRecentFiles } from "@/components/bazz-recent-files";
import { BazzFileThumbnail } from "@/components/bazz-file-thumbnail";
import { readRecent, saveRecent, type RecentPrint } from "@/lib/bazz-recent";
import { preparePortrait, passportSheet, type PhotoCrop } from "@/lib/bazz-photo";

const PassportCrop = lazy(() => import("@/components/bazz-passport-crop").then((module) => ({ default: module.BazzPassportCrop })));
const MAX_FILES_PER_BATCH = 5;

type SentOrder = { number: string; file: string };

function fileBase64(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve(result.startsWith("data:") ? (result.split(",")[1] ?? "") : "");
    };
    reader.onerror = () => reject(new Error("Your file could not be read. Please choose it again."));
    reader.onabort = () => reject(new Error("Reading your file was interrupted. Please choose it again."));
    reader.readAsDataURL(file);
  });
}

function SelectedFileCard({ file, disabled, onRemove }: { file: File; disabled: boolean; onRemove: () => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return <div className="relative min-w-0 overflow-hidden rounded-lg border bg-card">
    <div className="h-36 w-full overflow-hidden bg-muted"><BazzFileThumbnail fileName={file.name} source={url} className="object-contain" /></div>
    <p className="line-clamp-2 break-all px-3 pt-3 text-sm font-bold">{file.name}</p>
    <p className="px-3 pb-3 pt-1 text-xs text-muted-foreground">Ready to send</p>
    <Button type="button" variant="outline" size="icon" disabled={disabled} className="absolute right-2 top-2 size-10" aria-label={`Remove ${file.name}`} onClick={onRemove}><X /></Button>
  </div>;
}

export const Route = createFileRoute("/print")({ head: () => ({ meta: [
  { title: "Send to Print — Bazz Computer Services" },
  { name: "description", content: "Send documents, pictures or passport photos to Bazz without an account." },
  { property: "og:title", content: "Send to Print — Bazz Computer Services" },
  { property: "og:description", content: "Choose your files and print options. Collect at the shop." },
  { property: "og:type", content: "website" },
  { name: "twitter:card", content: "summary_large_image" },
] }), component: PrintPage });

function PrintPage() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [step, setStep] = useState<"details" | "file" | "done">("details");
  const [files, setFiles] = useState<File[]>([]);
  const [paperSize, setPaperSize] = useState<"A4" | "A3">("A4");
  const [colorMode, setColorMode] = useState<"bw" | "color">("bw");
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [recent, setRecent] = useState<RecentPrint[]>([]);
  const [kind, setKind] = useState<"document" | "passport">("document");
  const [portrait, setPortrait] = useState("");
  const [crop, setCrop] = useState<PhotoCrop | null>(null);
  const [photoCount, setPhotoCount] = useState(4);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [sentOrders, setSentOrders] = useState<SentOrder[]>([]);
  const photoInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => () => { if (portrait) URL.revokeObjectURL(portrait); }, [portrait]);
  useEffect(() => {
    readRecent().then((entries) => {
      if (entries.length) setRecent(entries);
      else {
        try {
          const old = JSON.parse(localStorage.getItem("bazz-recent") ?? "[]");
          if (Array.isArray(old)) setRecent(old.filter((entry) => typeof entry.number === "string" && typeof entry.file === "string").slice(0, 5));
        } catch { /* no old history */ }
      }
    }).catch(() => {});
  }, []);
  useEffect(() => {
    try {
      const value = document.cookie.split("; ").find((cookie) => cookie.startsWith("bazz-customer="));
      if (!value) return;
      const saved = JSON.parse(decodeURIComponent(value.slice("bazz-customer=".length)));
      if (typeof saved.name === "string" && typeof saved.phone === "string" && printOptionsSchema.safeParse({ ...saved, paperSize: "A4", colorMode: "bw", quantity: 1 }).success) {
        setName(saved.name);
        setPhone(saved.phone);
        setStep("file");
      }
    } catch { /* Missing or invalid cookie: ask for details. */ }
  }, []);

  function saveDetails(event: React.FormEvent) {
    event.preventDefault();
    const parsed = printOptionsSchema.safeParse({ name, phone, paperSize, colorMode, quantity });
    if (!parsed.success) { setError("Enter your name and phone number."); return; }
    document.cookie = `bazz-customer=${encodeURIComponent(JSON.stringify({ name: parsed.data.name, phone: parsed.data.phone }))}; Max-Age=2592000; Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    setError("");
    setStep("file");
  }

  function changeKind(next: "document" | "passport") {
    setKind(next);
    setFiles([]);
    setPortrait("");
    setCrop(null);
    setError("");
  }

  async function choosePortrait(next: File | undefined) {
    if (!next || busy) return;
    if (next.size === 0) { setError("This photo is empty. Please choose another photo."); return; }
    if (!["image/jpeg", "image/png"].includes(next.type) || next.size > MAX_PRINT_BYTES) { setError("Choose a JPG or PNG under 10 MB."); return; }
    setBusy(true);
    setError("");
    setPortrait("");
    setCrop(null);
    setFiles([]);
    setProgress("Opening photo…");
    try { setPortrait(await preparePortrait(next, setProgress)); }
    catch { setError("Photo could not be prepared. Check your internet and choose the photo again."); }
    finally { setBusy(false); setProgress(""); }
  }

  async function chooseFiles(next: FileList | null) {
    if (!next?.length || busy) return;
    setBusy(true);
    setProgress("Checking files…");
    setError("");
    const room = Math.max(0, MAX_FILES_PER_BATCH - files.length);
    const candidates = Array.from(next).slice(0, room);
    const validFiles: File[] = [];
    let problem = next.length > room ? "You can send up to 5 files at a time." : "";
    for (const candidate of candidates) {
      if (candidate.size === 0) { problem = `${candidate.name} is empty. Please choose another file.`; continue; }
      if (candidate.size > MAX_PRINT_BYTES) { problem = `${candidate.name} is over 10 MB.`; continue; }
      const contentType = printContentType(candidate.name);
      try {
        const bytes = new Uint8Array(await candidate.arrayBuffer());
        if (!validPrintSignature(bytes, contentType)) { problem = `${candidate.name} is not a supported text or document file.`; continue; }
        validFiles.push(candidate.type === contentType ? candidate : new File([candidate], candidate.name, { type: contentType }));
      } catch { problem = `${candidate.name} could not be read. Please choose it again.`; }
    }
    setFiles([...files, ...validFiles]);
    if (problem) setError(problem);
    setBusy(false);
    setProgress("");
  }

  async function submit() {
    if (busy || (kind === "document" ? !files.length : !portrait || !crop)) return;
    setBusy(true);
    setError("");
    setSentOrders([]);
    let uploads: { file: File; thumbnail: string }[] = files.map((file) => ({ file, thumbnail: "" }));
    try {
      if (kind === "passport" && portrait && crop) {
        const result = await passportSheet(portrait, crop, photoCount);
        uploads = [{ file: result.file, thumbnail: result.preview }];
      }
      const entries: RecentPrint[] = [];
      const sent: SentOrder[] = [];
      let unsent: File[] = [];
      let failure = "";
      for (let index = 0; index < uploads.length; index += 1) {
        const upload = uploads[index]!;
        setProgress(uploads.length === 1 ? "Sending…" : `Sending ${index + 1} of ${uploads.length}: ${upload.file.name}`);
        try {
          const base64 = await fileBase64(upload.file);
          if (!base64) throw new Error("Your file could not be read. Please choose it again.");
          const result = await sendGuestPrint({
            name,
            phone,
            paperSize: kind === "passport" ? "A4" : paperSize,
            colorMode: kind === "passport" ? "color" : colorMode,
            quantity: kind === "passport" ? 1 : quantity,
            printKind: kind,
            photoCount: kind === "passport" ? photoCount : undefined,
            message: message.trim() || undefined,
            fileName: upload.file.name,
            contentType: upload.file.type as PrintContentType,
            base64,
          });
          const entry: RecentPrint = { number: result.orderNumber, file: upload.file.name, at: Date.now() + index, blob: upload.file, ...(upload.thumbnail ? { preview: upload.thumbnail } : {}) };
          entries.unshift(entry);
          sent.push({ number: result.orderNumber, file: upload.file.name });
          try { await saveRecent(entry); } catch { /* Sending succeeded even if phone storage is full. */ }
        } catch (cause) {
          unsent = kind === "document" ? uploads.slice(index).map((item) => item.file) : [];
          const reason = cause instanceof Error ? cause.message : "Could not send. Please try again.";
          failure = sent.length ? `${sent.length} ${sent.length === 1 ? "file" : "files"} sent. ${unsent.length || 1} could not be sent: ${reason}` : reason;
          break;
        }
      }
      setFiles(unsent);
      setSentOrders(sent);
      if (entries.length) {
        setRecent((current) => [...entries, ...current].slice(0, 5));
        try { localStorage.setItem("bazz-recent", JSON.stringify([...entries, ...recent].slice(0, 5).map(({ number, file, at }) => ({ number, file, at })))); } catch { /* phone storage unavailable */ }
      }
      if (sent.length) {
        setStep("done");
        if (!unsent.length) setMessage("");
      }
      if (failure) setError(failure);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send. Please try again.");
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  return <div className="min-h-svh bg-background">
    <header className="mx-auto flex max-w-2xl items-center justify-between px-3 py-3 sm:px-5 sm:py-5"><Button asChild variant="ghost" size="icon" className="size-12"><Link to="/" aria-label="Back home"><ArrowLeft /></Link></Button><span className="font-bold">Bazz Computer Services</span><ThemeToggle /></header>
    <main className="mx-auto max-w-xl px-4 pb-12 pt-3 sm:px-5 sm:pt-5">
      {step !== "done" && <div className="mb-8 flex items-center gap-3 text-sm font-bold"><span className={step === "details" ? "text-primary" : "text-muted-foreground"}>1 · Your details</span><ArrowRight className="size-4 text-muted-foreground" /><span className={step === "file" ? "text-primary" : "text-muted-foreground"}>2 · Print</span></div>}
      {step === "details" && <><UserRound className="mb-4 size-9 text-primary" /><h1 className="mb-7 text-3xl font-bold">Your name & phone</h1><form onSubmit={saveDetails} className="space-y-6"><div><label htmlFor="customer-name" className="mb-2 block text-lg font-semibold">Name</label><Input id="customer-name" autoComplete="name" className="h-14 text-lg" value={name} onChange={(event) => setName(event.target.value)} required maxLength={60} /></div><div><label htmlFor="customer-phone" className="mb-2 block text-lg font-semibold">Phone number</label><Input id="customer-phone" type="tel" autoComplete="tel" className="h-14 text-lg" value={phone} onChange={(event) => setPhone(event.target.value)} required maxLength={20} /></div><Button className="h-16 w-full text-xl" type="submit">Continue <ArrowRight /></Button></form></>}
      {step === "file" && <>
        <div className="mb-6 flex items-center justify-between gap-3"><h1 className="text-3xl font-bold">{kind === "passport" ? "Passport photos" : "Print your files"}</h1><Button variant="link" onClick={() => setStep("details")}>Edit details</Button></div>
        <p className="mb-5 text-muted-foreground">{name} · {phone}</p>
        <div className="mb-6 grid grid-cols-2 gap-3"><Button disabled={busy} variant={kind === "document" ? "default" : "outline"} aria-pressed={kind === "document"} className="h-20 flex-col whitespace-normal text-base" onClick={() => changeKind("document")}><FileText />Documents</Button><Button disabled={busy} variant={kind === "passport" ? "default" : "outline"} aria-pressed={kind === "passport"} className="h-20 flex-col whitespace-normal text-base" onClick={() => changeKind("passport")}><UserRound />Passport photos</Button></div>
        <input ref={input} type="file" multiple hidden onChange={(event) => { void chooseFiles(event.target.files); event.target.value = ""; }} />
        <input ref={photoInput} type="file" accept="image/jpeg,image/png" multiple={kind === "document"} hidden onChange={(event) => { if (kind === "passport") void choosePortrait(event.target.files?.[0]); else void chooseFiles(event.target.files); event.target.value = ""; }} />
        <input ref={cameraInput} type="file" accept="image/jpeg,image/png" capture="user" hidden onChange={(event) => { void choosePortrait(event.target.files?.[0]); event.target.value = ""; }} />
        <div className="mb-6 grid grid-cols-2 gap-3"><Button variant="outline" className="h-24 flex-col whitespace-normal text-base" disabled={busy || files.length >= MAX_FILES_PER_BATCH} onClick={() => kind === "passport" ? photoInput.current?.click() : input.current?.click()}>{kind === "passport" ? <Images className="size-8" /> : <FileUp className="size-8" />}{kind === "passport" ? "Choose photo" : files.length ? "Add more files" : "Choose files"}</Button><Button variant="outline" className="h-24 flex-col whitespace-normal text-base" disabled={busy || files.length >= MAX_FILES_PER_BATCH} onClick={() => kind === "passport" ? cameraInput.current?.click() : photoInput.current?.click()}>{kind === "passport" ? <Camera className="size-8" /> : <Images className="size-8" />}{kind === "passport" ? "Take photo" : "Phone pictures"}</Button></div>
        {progress && <p role="status" className="mb-6 flex items-center justify-center gap-3 break-words text-center text-primary"><Loader2 className="shrink-0 animate-spin" />{progress}</p>}
        {kind === "passport" && portrait && <Suspense fallback={<p>Opening photo…</p>}><PassportCrop key={portrait} source={portrait} onCrop={setCrop} /></Suspense>}
        {kind === "document" && !!files.length && <section className="mb-7" aria-label="Files ready to send"><p className="mb-3 font-bold">{files.length} {files.length === 1 ? "file" : "files"} ready</p><div className="grid grid-cols-2 gap-3">{files.map((file, index) => <SelectedFileCard key={`${file.name}-${file.size}-${file.lastModified}-${index}`} file={file} disabled={busy} onRemove={() => setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))} />)}</div></section>}
        {kind === "passport" && <fieldset className="mb-7"><legend className="mb-3 text-lg font-bold">How many photos?</legend><div className="grid grid-cols-4 gap-2">{[2, 4, 8, 16].map((count) => <Button key={count} disabled={busy} className="h-16 text-xl" variant={photoCount === count ? "default" : "outline"} aria-pressed={photoCount === count} onClick={() => setPhotoCount(count)}>{count}</Button>)}</div></fieldset>}
        {kind === "document" && <>
          <fieldset className="mb-7"><legend className="mb-3 text-lg font-bold">Paper size <span className="text-sm font-normal text-muted-foreground">for all files</span></legend><div className="grid grid-cols-2 gap-3">{(["A4", "A3"] as const).map((size) => <Button disabled={busy} key={size} aria-pressed={paperSize === size} variant={paperSize === size ? "default" : "outline"} className="h-16 text-xl" onClick={() => setPaperSize(size)}>{paperSize === size && <Check />}{size}</Button>)}</div></fieldset>
          <fieldset className="mb-7"><legend className="mb-3 text-lg font-bold">Color <span className="text-sm font-normal text-muted-foreground">for all files</span></legend><div className="grid grid-cols-2 gap-3">{(["bw", "color"] as const).map((mode) => <Button disabled={busy} key={mode} aria-pressed={colorMode === mode} variant={colorMode === mode ? "default" : "outline"} className="h-16 whitespace-normal text-base" onClick={() => setColorMode(mode)}>{colorMode === mode && <Check />}{mode === "bw" ? "Black & white" : "Color"}</Button>)}</div></fieldset>
          <div className="mb-8"><label htmlFor="copies" className="mb-3 block text-lg font-bold">Copies of each file</label><div className="flex gap-3"><Button disabled={busy || quantity <= 1} aria-label="Fewer copies" variant="outline" className="size-14 shrink-0" onClick={() => setQuantity((current) => current - 1)}><Minus /></Button><Input disabled={busy} id="copies" className="h-14 text-center text-xl" type="number" min={1} max={999} value={quantity} onChange={(event) => setQuantity(Math.min(999, Math.max(1, Number(event.target.value) || 1)))} /><Button disabled={busy || quantity >= 999} aria-label="More copies" variant="outline" className="size-14 shrink-0" onClick={() => setQuantity((current) => current + 1)}><Plus /></Button></div></div>
        </>}
        <div className="mb-8"><label htmlFor="message" className="mb-3 block text-lg font-bold">Message to staff <span className="text-sm font-normal text-muted-foreground">(optional)</span></label><textarea id="message" disabled={busy} maxLength={500} rows={3} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Tell staff anything about your files" className="w-full rounded-md border bg-card p-3 text-base" /></div>
        <p className="mb-4 text-center text-sm text-muted-foreground">Price agreed at pickup.</p>
        <Button disabled={busy || (kind === "document" ? !files.length : !portrait || !crop)} variant="success" className="h-16 w-full text-xl font-bold" onClick={submit}>{busy ? <Loader2 className="animate-spin" /> : <Printer />}{busy ? progress || "Sending…" : kind === "passport" ? "Send photos" : files.length > 1 ? `Send ${files.length} files` : "Send to Print"}</Button>
      </>}
      {step === "done" && <div className="py-10 text-center"><CheckCircle2 className="mx-auto mb-6 size-20 text-success" /><h1 className="text-4xl font-bold">{files.length ? "Some files sent" : sentOrders.length > 1 ? `${sentOrders.length} files sent!` : "Sent!"}</h1><p className="mt-6 text-muted-foreground">Your order {sentOrders.length === 1 ? "number" : "numbers"}</p><ul className="mt-3 space-y-3">{sentOrders.map((order) => <li key={order.number} className="rounded-lg border bg-card p-3"><span className="block break-all text-sm">{order.file}</span><span className="mt-1 block break-all font-mono text-xl font-bold">{order.number}</span></li>)}</ul><p className="mt-6 text-lg">Collect at Bazz Computer Services.</p><Button className="mt-8 h-16 w-full text-lg" onClick={() => { if (!files.length) { setPortrait(""); setCrop(null); } setSentOrders([]); setError(""); setStep("file"); }}>{files.length ? "Try unsent files" : "Print more files"}<Plus /></Button></div>}
      {error && <p role="alert" className="mt-5 rounded-md border border-destructive bg-card p-3 text-destructive">{error}</p>}
      {step !== "details" && <BazzRecentFiles entries={recent} />}
    </main>
  </div>;
}
