import { Check, ChevronDown, ChevronRight, File, Folder, FolderOpen, FolderPlus, FolderUp, Lock, Search, ShieldCheck, Upload, X } from "lucide-react";

const C = {
  bg: "#f2ece0", card: "#fbf8f1", ink: "#0e2a2e", muted: "#4a5d61", line: "#0e2a2e", soft: "#c9bfae", accent: "#f8c21c", primary: "#0f4a52", ok: "#1d7a4f",
};
const font = { fontFamily: "'Atkinson Hyperlegible', system-ui, sans-serif" };
const display = { fontFamily: "'Bricolage Grotesque', system-ui, sans-serif", letterSpacing: "-0.02em" };

function Tabs({ on }: { on: number }) {
  const tabs = ["Upload files / folders", "Add to a folder", "Write a guide"];
  return (
    <div className="grid grid-cols-3 gap-1 rounded-xl border-2 p-1" style={{ borderColor: C.line, background: C.card }}>
      {tabs.map((t, i) => (
        <div key={t} className="flex min-h-11 items-center justify-center rounded-lg px-2 text-center text-sm font-bold" style={i === on ? { background: C.ink, color: C.card } : { color: C.ink }}>{t}</div>
      ))}
    </div>
  );
}

const Label = ({ children }: { children: React.ReactNode }) => <div className="mb-1.5 text-sm font-bold uppercase tracking-wide">{children}</div>;
const Input = ({ value, placeholder, icon }: { value?: string; placeholder?: string; icon?: React.ReactNode }) => (
  <div className="flex min-h-12 items-center gap-2 rounded-xl border-2 px-3" style={{ borderColor: C.soft, background: C.card }}>
    {icon}{value ? <span className="font-bold">{value}</span> : <span style={{ color: C.muted }}>{placeholder}</span>}
  </div>
);

function FileRow({ name, size, sub }: { name: string; size: string; sub?: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm" style={{ borderColor: C.soft, background: C.card }}>
      <File className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate font-bold">{sub && <span style={{ color: C.muted }} className="font-normal">{sub} / </span>}{name}</span>
      <span style={{ color: C.muted }}>{size}</span>
      <X className="h-4 w-4" style={{ color: C.muted }} />
    </div>
  );
}

function DropZone({ compact }: { compact?: boolean }) {
  return (
    <div className="space-y-3 rounded-xl border-2 border-dashed p-4 text-center" style={{ borderColor: C.soft }}>
      <p className="font-bold">Drag files or folders here</p>
      {!compact && <p className="text-sm" style={{ color: C.muted }}>PDFs, documents, slides, images, videos</p>}
      <div className="grid grid-cols-2 gap-3">
        <div className="flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 font-bold" style={{ borderColor: C.line, background: C.card, boxShadow: `3px 3px 0 ${C.line}` }}><Upload className="h-5 w-5" /> Files</div>
        <div className="flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 font-bold" style={{ borderColor: C.line, background: C.card, boxShadow: `3px 3px 0 ${C.line}` }}><FolderUp className="h-5 w-5" /> Folders</div>
      </div>
    </div>
  );
}

function Primary({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 text-lg font-bold" style={{ borderColor: C.line, background: C.accent, boxShadow: `3px 3px 0 ${C.line}` }}>{children}</div>;
}

function Dialog({ title, step, children }: { title: string; step: string; children: React.ReactNode }) {
  return (
    <div className="w-[480px]">
      <div className="mb-2 font-mono text-xs font-bold uppercase tracking-widest" style={{ color: C.muted }}>{step}</div>
      <div className="space-y-4 rounded-2xl border-2 p-6" style={{ borderColor: C.line, background: C.bg, boxShadow: `6px 6px 0 ${C.line}` }}>
        <div className="flex items-center justify-between"><h2 className="text-3xl font-extrabold" style={display}>{title}</h2><X className="h-5 w-5" /></div>
        {children}
      </div>
    </div>
  );
}

/** Option 1: the upload as it works today — type or pick a topic, upload files / folders. No new "master folder". */
function UploadByTopic() {
  return (
    <Dialog title="Add to library" step="Option 1 · Upload files / folders (same as today)">
      <Tabs on={0} />
      <div>
        <Label>Topic</Label>
        <Input value="Rig handling" />
        <p className="mt-1 text-sm" style={{ color: C.muted }}>All files go under this topic. Folders keep their structure.</p>
      </div>
      <div className="flex min-h-12 items-center gap-3 rounded-xl border-2 px-3 font-bold" style={{ borderColor: C.soft, background: C.card }}>
        <span className="grid h-6 w-6 place-items-center rounded border-2" style={{ borderColor: C.line }} />
        <span>Supervisors only <span className="block text-sm font-normal" style={{ color: C.muted }}>FOs won't see these files and get no email</span></span>
      </div>
      <div>
        <DropZone />
        <div className="mt-3 space-y-1.5">
          <FileRow name="Harness check.pdf" size="2.1 MB" />
          <FileRow name="Night rig setup.mp4" size="84 MB" sub="Night shift" />
        </div>
      </div>
      <Primary><Upload className="h-5 w-5" /> Upload to library</Primary>
    </Dialog>
  );
}

function TreeRow({ name, depth = 0, open, count, selected, sup }: { name: string; depth?: number; open?: boolean; count: number; selected?: boolean; sup?: boolean }) {
  return (
    <div className="flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm" style={{ paddingLeft: 8 + depth * 22, ...(selected ? { background: C.ink, color: C.card } : {}) }}>
      {open === undefined ? <span className="w-4" /> : open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
      {open ? <FolderOpen className="h-4 w-4" /> : <Folder className="h-4 w-4" />}
      <span className="flex-1 truncate font-bold">{name}</span>
      {sup && <ShieldCheck className="h-4 w-4" />}
      <span className="font-mono text-xs opacity-70">{count}</span>
      {selected && <Check className="h-4 w-4" />}
    </div>
  );
}

/** Option 2: pick any existing folder (or sub-folder), then upload into it. */
function AddToFolder() {
  return (
    <Dialog title="Add to library" step="Option 2 · Upload into an existing folder">
      <Tabs on={1} />
      <div>
        <Label>1. Pick the folder</Label>
        <Input placeholder="Search folders…" icon={<Search className="h-5 w-5" />} />
        <div className="mt-2 max-h-56 space-y-0.5 overflow-hidden rounded-xl border-2 p-1.5" style={{ borderColor: C.soft, background: C.card }}>
          <TreeRow name="Apps" open={false} count={2} />
          <TreeRow name="Rig handling" open count={5} />
          <TreeRow name="Day shift" depth={1} count={2} />
          <TreeRow name="Night shift" depth={1} count={3} selected />
          <TreeRow name="Safety and escalation" open={false} count={4} />
          <TreeRow name="Supervisor guides" open={false} count={1} sup />
        </div>
        <div className="mt-2 flex items-center gap-1.5 text-sm font-bold underline"><FolderPlus className="h-4 w-4" /> New sub-folder inside "Night shift"</div>
      </div>
      <div className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-bold" style={{ background: "#e7dfcf" }}>
        <Lock className="h-4 w-4" /> Going to: Rig handling / Night shift
      </div>
      <div>
        <Label>2. Add files</Label>
        <DropZone compact />
        <div className="mt-3 space-y-1.5">
          <FileRow name="Rain cover steps.pdf" size="1.3 MB" />
        </div>
      </div>
      <Primary><Upload className="h-5 w-5" /> Upload 1 file to Night shift</Primary>
    </Dialog>
  );
}

export function AddToLibraryFlows() {
  return (
    <div className="flex min-h-screen items-start justify-center gap-12 p-10" style={{ ...font, background: "#e9e2d3", color: C.ink }}>
      <UploadByTopic />
      <AddToFolder />
    </div>
  );
}
