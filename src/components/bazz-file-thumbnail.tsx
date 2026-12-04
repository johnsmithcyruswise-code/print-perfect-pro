import { FileText } from "lucide-react";
import { cn } from "@/lib/utils";

export function fileExtension(fileName: string): string {
  return fileName.split(".").pop()?.toUpperCase() || "FILE";
}

export function BazzFileThumbnail({ fileName, source, className }: { fileName: string; source?: string; className?: string | undefined }) {
  if (source) return <img src={source} alt={`${fileName} thumbnail`} className={cn("h-full w-full object-cover", className)} />;
  return <div aria-hidden="true" className={cn("relative flex h-full w-full flex-col items-center justify-center overflow-hidden bg-secondary p-2 text-secondary-foreground", className)}>
    <div className="absolute left-3 right-3 top-3 space-y-1 opacity-30"><div className="h-1 rounded-full bg-current" /><div className="h-1 w-3/4 rounded-full bg-current" /></div>
    <FileText className="mb-1 size-7 text-primary" />
    <span className="rounded-sm bg-card px-2 py-0.5 text-xs font-black tracking-wide text-brand">{fileExtension(fileName)}</span>
    <div className="absolute bottom-3 left-3 right-3 space-y-1 opacity-30"><div className="h-1 rounded-full bg-current" /><div className="h-1 w-2/3 rounded-full bg-current" /></div>
  </div>;
}
