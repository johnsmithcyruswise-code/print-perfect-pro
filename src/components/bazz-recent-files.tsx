import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { RecentPrint } from "@/lib/bazz-recent";
import { BazzFileThumbnail } from "@/components/bazz-file-thumbnail";

function LocalPreview({ entry, className }: { entry: RecentPrint; className?: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!entry.blob) return;
    const next = URL.createObjectURL(entry.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [entry.blob]);
  const source = entry.preview || (entry.blob?.type.startsWith("image/") ? url : "");
  return <BazzFileThumbnail fileName={entry.file} source={source} className={className} />;
}

function LocalText({ blob }: { blob: Blob }) {
  const [text, setText] = useState("Opening text…");
  useEffect(() => { blob.text().then(setText).catch(() => setText("This text could not be shown.")); }, [blob]);
  return <pre className="h-full w-full overflow-auto whitespace-pre-wrap break-words bg-card p-4 text-left text-sm">{text}</pre>;
}

export function BazzRecentFiles({ entries }: { entries: RecentPrint[] }) {
  const [selected, setSelected] = useState<RecentPrint | null>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!selected?.blob) { setUrl(""); return; }
    const next = URL.createObjectURL(selected.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [selected]);
  if (!entries.length) return null;
  return <section className="mt-9 border-t pt-6">
    <h2 className="mb-4 text-xl font-bold">Your recent files</h2>
    <ul className="grid grid-cols-2 gap-3">{entries.map((entry) => <li key={entry.number}>
      <Button variant="outline" disabled={!entry.blob} className="h-auto w-full flex-col items-stretch gap-0 overflow-hidden whitespace-normal p-0 text-left" onClick={() => setSelected(entry)}>
        <span className="block h-32 w-full overflow-hidden bg-muted"><LocalPreview entry={entry} /></span>
        <span className="block min-w-0 p-3"><span className="line-clamp-2 break-all text-sm font-bold">{entry.file}</span><span className="mt-1 block truncate font-mono text-xs text-muted-foreground">{entry.number}</span></span>
      </Button>
    </li>)}</ul>
    <Dialog open={!!selected} onOpenChange={(open) => { if (!open) setSelected(null); }}>
      <DialogContent className="max-w-xl"><DialogTitle className="break-all pr-6">{selected?.file}</DialogTitle>
        {selected && <div className="flex h-80 items-center justify-center overflow-hidden rounded-md bg-muted">
          {selected.blob?.type === "application/pdf" && !selected.preview ? <iframe title="Document preview" src={url} className="h-full w-full" /> : selected.blob?.type === "text/plain" ? <LocalText blob={selected.blob} /> : <LocalPreview entry={selected} className="object-contain" />}
        </div>}
        <div className="flex gap-3"><Button asChild className="h-12 flex-1"><a href={url} download={selected?.file}><Download />Save file</a></Button><Button variant="outline" className="h-12" onClick={() => setSelected(null)}><X />Close</Button></div>
      </DialogContent>
    </Dialog>
  </section>;
}
