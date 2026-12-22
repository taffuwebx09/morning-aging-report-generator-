import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  UploadCloud, FileSpreadsheet, Download, CheckCircle2, AlertTriangle,
  LoaderCircle, ShieldCheck, RefreshCw, LockKeyhole, Wifi, HardDrive,
  Zap, Brush, Repeat2, BarChart3, Headphones, LayoutDashboard, Sun,
  Users, Mail, Settings, Eye, Send, ChevronRight, Bell, Clock3, Save,
  Menu, X, FileText, Trash2, AlertCircle
} from "lucide-react";
import "./style.css";

const API = "http://127.0.0.1:47831";
const TOKEN_KEY = "morning-aging-processor-token";
const AGING = ["0 days", "1 days", "2 days", "3 days", "4 days", "5 days", ">5 days"];
const REPORTS = [
  { id: "morning", title: "Morning Aging Report", short: "Morning Aging", description: "Complete aging analysis (All remarks)", icon: Sun, color: "amber", file: "Morning_Aging_Report.xlsx" },
  { id: "cs", title: "CS Aging Report", short: "CS Aging", description: "Client-wise shipment count (CS)", icon: Users, color: "purple", file: "CS_Aging_Report.xlsx" },
  { id: "security", title: "Security Aging Report", short: "Security Aging", description: "SR-wise aging analysis (Security)", icon: ShieldCheck, color: "gold", file: "Security_Aging_Report.xlsx" }
];
const DEFAULT_MAIL = {
  morning: { to: [], cc: [], subject: "Morning Aging Report :: Surat_Brpc (Gujarat) :: {{DATE}}", body: "Dear Team,\n\nPlease find attached the Morning Aging Report for Surat_Brpc (Gujarat) as on {{DATE}}.\n\nRegards,\nPST Operations" },
  cs: { to: [], cc: [], subject: "CS Aging Report :: Surat_Brpc (Gujarat) :: {{DATE}}", body: "Dear Team,\n\nPlease find attached the CS Aging Report for Surat_Brpc (Gujarat) as on {{DATE}}.\n\nRegards,\nPST Operations" },
  security: { to: [], cc: [], subject: "Security Aging Report :: Surat_Brpc (Gujarat) :: {{DATE}}", body: "Dear Team,\n\nPlease find attached the Security Aging Report for Surat_Brpc (Gujarat) as on {{DATE}}.\n\nRegards,\nPST Operations" }
};

function localFetch(url, options = {}) {
  return fetch(new Request(url, { ...options, targetAddressSpace: "loopback", mode: "cors" }));
}
function prettySize(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
function readMailSettings() {
  try { return { ...DEFAULT_MAIL, ...JSON.parse(localStorage.getItem("aging-report-mail-settings") || "{}") }; }
  catch { return DEFAULT_MAIL; }
}


const DEFAULT_DESIGN = { headerBg:"#dce7f6", headerText:"#203b61", borderColor:"#a9bad2", borderWidth:1, fontSize:12, cellPadding:7, subtotalBg:"#dceaf8", grandBg:"#bbd5f2", fontFamily:"Arial", alignment:"center" };
function readReportDesigns() {
  try { return { morning:{...DEFAULT_DESIGN}, cs:{...DEFAULT_DESIGN}, security:{...DEFAULT_DESIGN}, ...JSON.parse(localStorage.getItem("aging-report-designs") || "{}") }; }
  catch { return { morning:{...DEFAULT_DESIGN}, cs:{...DEFAULT_DESIGN}, security:{...DEFAULT_DESIGN} }; }
}

function App() {
  const picker = useRef(null);
  const poll = useRef(null);
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const [connected, setConnected] = useState(false);
  const [gmail, setGmail] = useState({connected:false,email:""});
  const [gmailBusy, setGmailBusy] = useState(false);
  const [showProcessorConnect, setShowProcessorConnect] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState("idle");
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");
  const [page, setPage] = useState("dashboard");
  const [mailSettings, setMailSettings] = useState(readMailSettings);
  const [reportDesigns, setReportDesigns] = useState(readReportDesigns);
  const [mailDraft, setMailDraft] = useState({ report: "morning", to: "", cc: "", subject: "", body: "" });
  const [notice, setNotice] = useState("");
  const [mobileNav, setMobileNav] = useState(false);

  useEffect(() => () => { if (poll.current) clearTimeout(poll.current); }, []);
  useEffect(() => { localStorage.setItem("aging-report-mail-settings", JSON.stringify(mailSettings)); }, [mailSettings]);
  useEffect(() => { localStorage.setItem("aging-report-designs", JSON.stringify(reportDesigns)); }, [reportDesigns]);
  useEffect(() => {
    const savedToken = localStorage.getItem(TOKEN_KEY);
    if (!savedToken) return;
    let cancelled = false;
    (async () => {
      try {
        const health = await localFetch(`${API}/api/health`, { cache: "no-store" });
        if (!health.ok) return;
        const verify = await localFetch(`${API}/api/verify`, { headers: { "X-Processor-Token": savedToken }, cache: "no-store" });
        if (!verify.ok || cancelled) return;
        setConnected(true);
        const response = await localFetch(`${API}/api/state`, { headers: { "X-Processor-Token": savedToken }, cache: "no-store" });
        const data = await response.json().catch(() => ({}));
        if (!cancelled && data?.id) { setJob(data); if (data.reportDesigns) setReportDesigns(prev => ({...prev, ...data.reportDesigns})); setStatus("done"); setProgress(100); setStage("Saved reports restored"); }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, []);

  async function refreshGmailStatus() {
    if (!connected || !token) return;
    try {
      const r = await localFetch(`${API}/api/gmail/status`, { headers:{"X-Processor-Token":token}, cache:"no-store" });
      const d = await r.json().catch(()=>({}));
      if (r.ok) setGmail({connected:Boolean(d.connected),email:d.email||""});
    } catch {}
  }
  useEffect(() => { refreshGmailStatus(); }, [connected, token]);
  async function connectGmail() {
    if (!connected) { setError("Pehle Local Processor connect karo."); return; }
    const popup = window.open("about:blank","morning-aging-gmail-oauth","width=620,height=760");
    setGmailBusy(true); setError("");
    try {
      const r = await localFetch(`${API}/api/gmail/auth-url`, {method:"POST",headers:{"X-Processor-Token":token}});
      const d = await r.json().catch(()=>({}));
      if (!r.ok || !d.url) throw new Error(d.error || "Google sign-in start nahi hua.");
      if (popup) popup.location.href = d.url; else window.location.href = d.url;
      for (let i=0;i<80;i++) {
        await new Promise(resolve=>setTimeout(resolve,1500));
        const check = await localFetch(`${API}/api/gmail/status`,{headers:{"X-Processor-Token":token},cache:"no-store"}).then(x=>x.json()).catch(()=>({}));
        if (check.connected) { setGmail({connected:true,email:check.email||""}); setNotice(`Gmail connected: ${check.email}`); break; }
      }
    } catch(e) { if(popup) popup.close(); setError(e.message || "Gmail connect nahi hua."); }
    finally { setGmailBusy(false); }
  }
  async function disconnectGmail() {
    try {
      const r=await localFetch(`${API}/api/gmail/disconnect`,{method:"DELETE",headers:{"X-Processor-Token":token}});
      if(!r.ok) throw new Error("Gmail disconnect nahi hua.");
      setGmail({connected:false,email:""});
    } catch(e) { setError(e.message); }
  }
  async function connect() {
    const key = token.trim();
    if (!key) { setError("Processor terminal se local key copy karke yahan paste karo."); return; }
    setConnecting(true); setError(""); setConnected(false);
    try {
      const health = await localFetch(`${API}/api/health`, { cache: "no-store" });
      if (!health.ok) throw new Error("Local processor se response nahi mila.");
      const response = await localFetch(`${API}/api/verify`, { headers: { "X-Processor-Token": key }, cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Local processor key incorrect hai.");
      localStorage.setItem(TOKEN_KEY, key); setToken(key); setConnected(true);
      const saved = await localFetch(`${API}/api/state`, { headers: { "X-Processor-Token": key }, cache: "no-store" }).then(r => r.json()).catch(() => ({}));
      if (saved?.id) { setJob(saved); if (saved.reportDesigns) setReportDesigns(prev => ({...prev, ...saved.reportDesigns})); setStatus("done"); setProgress(100); setStage("Saved reports restored"); }
    } catch (e) {
      const message = e?.message || "";
      setError(message.includes("Failed to fetch") ? "Processor connect nahi hua. `npm run processor` terminal mein running rakho. Browser Local Network / Loopback permission maange toh Allow karo." : message);
    } finally { setConnecting(false); }
  }
  function chooseFile(next) {
    setError("");
    if (!next) return;
    if (!/\.csv$/i.test(next.name)) { setFile(null); setStatus("idle"); setError("Please projection CSV file upload karo (.csv)."); return; }
    setFile(next); setStatus("ready"); setProgress(0);
  }
  async function refreshJob(id) {
    const response = await localFetch(`${API}/api/jobs/${encodeURIComponent(id)}`, { headers: { "X-Processor-Token": token }, cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Processing status read nahi ho saka.");
    setJob(data); setProgress(data.progress || 0); setStage(data.stage || "");
    if (data.status === "completed") { setStatus("done"); return; }
    if (data.status === "error") { setStatus("error"); throw new Error(data.error || "CSV processing fail hui."); }
    setStatus("processing");
    poll.current = setTimeout(() => refreshJob(id).catch(e => { setStatus("error"); setError(e.message || "Job status read failed."); }), 1200);
  }
  function startProcessing() {
    if (!connected) { setError("Pehle local processor connect karo."); return; }
    if (!file) { setError("Pehle CSV file select karo."); return; }
    if (job && !window.confirm("New CSV process karne se current saved reports replace ho jayengi. Continue?")) return;
    if (poll.current) clearTimeout(poll.current);
    setError(""); setJob(null); setStatus("uploading"); setUploadProgress(0); setStage("Uploading CSV to your own laptop");
    const body = new FormData(); body.append("file", file, file.name); setUploadProgress(10);
    localFetch(`${API}/api/jobs`, { method: "POST", headers: { "X-Processor-Token": token }, body })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.jobId) throw new Error(data.error || `Upload failed: HTTP ${response.status}`);
        setUploadProgress(100); setStage("Upload complete. Streaming CSV processing started."); return refreshJob(data.jobId);
      }).catch(e => { setStatus("error"); setError(e.message || "CSV upload/processing could not start."); });
  }
  async function downloadWorkbook(reportId = "all") {
    if (!job?.id) return;
    setError("");
    try {
      const response = await localFetch(`${API}/api/jobs/${encodeURIComponent(job.id)}/ticket`, { method: "POST", headers: { "X-Processor-Token": token, "Content-Type": "application/json" }, body: JSON.stringify({ reportId }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.url) throw new Error(body.error || "Download link could not be created.");
      const anchor = document.createElement("a"); anchor.href = body.url; anchor.download = body.filename || job.filename || "Aging_Report.xlsx";
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setStage("Download started. Local processor terminal open rakho jab tak file complete download na ho.");
    } catch (e) { setError(e.message || "Download start nahi ho saka."); }
  }
  async function clearAllData() {
    if (!connected) { setError("Clear All Data ke liye pehle local processor connect karo."); return; }
    if (!window.confirm("Clear All Data? Uploaded CSV se generated teeno reports aur saved workbook permanently delete ho jayenge.")) return;
    try {
      const response = await localFetch(`${API}/api/data`, { method: "DELETE", headers: { "X-Processor-Token": token } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Data clear nahi hua.");
      if (poll.current) clearTimeout(poll.current);
      setJob(null); setFile(null); setStatus("idle"); setProgress(0); setStage(""); setError("");
      if (picker.current) picker.current.value = "";
      setNotice("All saved report data cleared."); setTimeout(() => setNotice(""), 3500);
    } catch (e) { setError(e.message || "Data clear nahi hua."); }
  }
  function disconnect() { setConnected(false); localStorage.removeItem(TOKEN_KEY); setToken(""); }
  function openMailSettings(id) {
    const saved = mailSettings[id] || DEFAULT_MAIL[id];
    setMailDraft({ report: id, to: saved.to.join(", "), cc: saved.cc.join(", "), subject: saved.subject, body: saved.body });
    setPage(`${id}-settings`);
  }
  function saveMailSettings() {
    const split = value => value.split(/[;,\\n]/).map(v => v.trim()).filter(Boolean);
    setMailSettings(prev => ({ ...prev, [mailDraft.report]: { to: split(mailDraft.to), cc: split(mailDraft.cc), subject: mailDraft.subject, body: mailDraft.body } }));
    setNotice("Mail settings saved on this browser."); setTimeout(() => setNotice(""), 3500);
  }
  async function sendReportMail(reportId) {
    if (!gmail.connected) { setError("Mail bhejne se pehle Connect Gmail karke apna @delhivery.com account authorize karo."); return; }
    if (!connected || !job?.id) { setError("Mail send karne se pehle local processor connect karke reports generate karo."); return; }
    const settings = mailSettings[reportId] || DEFAULT_MAIL[reportId];
    if (!settings.to?.length) { setError("Is report ke Mail Settings mein To email IDs save karo."); openMailSettings(reportId); return; }
    setError(""); setNotice("Sending email with embedded report table and matching Excel workbook attachment…");
    try {
      const response = await localFetch(`${API}/api/jobs/${encodeURIComponent(job.id)}/send`, {
        method: "POST", headers: { "X-Processor-Token": token, "Content-Type": "application/json" },
        body: JSON.stringify({ reportId, to: settings.to, cc: settings.cc, subject: settings.subject, body: settings.body, design: reportDesigns[reportId] || DEFAULT_DESIGN })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Email send failed.");
      setNotice(`${data.report} sent successfully to ${data.recipients} recipients.`);
    } catch (e) { setNotice(""); setError(e.message || "Email send nahi hua."); }
  }
  function showSendNotice(report) {
    setNotice(`${report} email sending integration abhi connect nahi hai. Settings save ho sakti hain; actual sending ke liye mail service integration required hai.`);
    setTimeout(() => setNotice(""), 5500);
  }
  const preview = job?.reportPreview || [];
  const currentReport = REPORTS.find(r => r.id === page) || REPORTS.find(r => page === `${r.id}-settings`);
  const isSettings = page.endsWith("-settings");
  const currentSettingsReport = isSettings ? REPORTS.find(r => `${r.id}-settings` === page) : null;

  function Header() {
    return <header className="topbar">
      <button className="mobile-menu" onClick={() => setMobileNav(v => !v)} aria-label="Toggle menu">{mobileNav ? <X /> : <Menu />}</button>
      <div className="brand"><div className="brand-icon"><BarChart3 size={23} /></div><div><b>PST Reports</b><span>Aging & Mail Automation</span></div></div>
      <nav className="top-nav"><button className={page === "dashboard" ? "active" : ""} onClick={() => setPage("dashboard")}>Dashboard</button><button className={page === "reports" ? "active" : ""} onClick={() => setPage("reports")}>Reports</button></nav>
      {connected && <div className="processor-connect-wrap">{gmail.connected ? <button className="pill processor-status online" title={gmail.email} onClick={disconnectGmail}><i />Gmail: {gmail.email} · Disconnect</button> : <button className="pill processor-status offline" onClick={connectGmail} disabled={gmailBusy}><i />{gmailBusy ? "Connecting Gmail…" : "Connect Gmail"}</button>}</div>}
      <div className="processor-connect-wrap">
        <button className={`pill processor-status ${connected ? "online" : "offline"}`} onClick={() => setShowProcessorConnect(v => !v)} aria-expanded={showProcessorConnect}>
          <i />{connected ? "Processor Online" : "Processor Offline"}<ChevronRight className={showProcessorConnect ? "processor-chevron open" : "processor-chevron"} size={13} />
        </button>
        {showProcessorConnect && <div className="processor-connect-popover">
          <div className="processor-popover-head"><div><b>Local Processor</b><small>Connect this browser to your Windows PC</small></div><button className="processor-close" onClick={() => setShowProcessorConnect(false)} aria-label="Close">×</button></div>
          {connected ? <>
            <div className="processor-connected"><CheckCircle2 size={18} /><span><b>Connected successfully</b><small>Reports can now be processed on this PC.</small></span></div>
            <button className="processor-disconnect" onClick={() => { disconnect(); setShowProcessorConnect(false); }}>Disconnect this PC</button>
          </> : <>
            <label className="processor-key-label" htmlFor="processor-local-key">Processor key</label>
            <input id="processor-local-key" className="processor-key-input" type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} placeholder="Paste key from processor window" onKeyDown={e => { if (e.key === "Enter") connect(); }} />
            <button className="processor-connect-button" onClick={connect} disabled={connecting || !token.trim()}>{connecting ? <><LoaderCircle size={15} className="spin" />Connecting…</> : <><Wifi size={15} />Connect Processor</>}</button>
            <small className="processor-connect-help">Keep “Start Morning Aging Processor” running on your Windows PC. The key is saved securely in this browser.</small>
          </>}
        </div>}
      </div>
      <button className="icon-btn" title="Notifications"><Bell size={18} /></button>
      <div className="profile"><span className="avatar">T</span><div><b>Admin</b><small>Report Manager</small></div></div>
    </header>;
  }
  function Sidebar() {
    return <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
      <button className={page === "dashboard" ? "selected" : ""} onClick={() => { setPage("dashboard"); setMobileNav(false); }}><LayoutDashboard />Dashboard</button>
      <div className="side-label">REPORT SECTIONS</div>
      {REPORTS.map(r => { const Icon = r.icon; return <button key={r.id} className={page === r.id || page === `${r.id}-settings` ? "selected" : ""} onClick={() => { setPage(r.id); setMobileNav(false); }}><Icon className={r.color} />{r.short}<ChevronRight className="side-arrow" /></button>; })}
      <div className="sidebar-bottom"><div className="side-help"><Headphones size={17} /><span>Need help?<small>Processor setup guide</small></span></div><span className="version">v2.5.0</span></div>
    </aside>;
  }
  function UploadPanel() {
    return <section className="upload-panel">
      <div className="upload-drop" onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); chooseFile(e.dataTransfer.files?.[0]); }}>
        <input ref={picker} type="file" hidden accept=".csv,text/csv" onChange={e => chooseFile(e.target.files?.[0])} />
        <div className="cloud-icon"><UploadCloud size={30} /></div><h3>{file ? file.name : job?.originalName || "Upload Projection CSV"}</h3>
        <p>{file ? `${prettySize(file.size)} · Ready to process` : "Upload once — reports for all 3 sections will be generated."}</p>
        <button className="primary-btn" onClick={() => picker.current?.click()} disabled={status === "uploading" || status === "processing"}><FileSpreadsheet size={16} />Choose CSV File</button>
      </div>
      <div className="upload-meta">
        <div className="source-file"><FileSpreadsheet size={27} /><div><b>{file ? file.name : job?.originalName || "No projection file selected"}</b><small>{file ? prettySize(file.size) : job?.uploadSize ? `${prettySize(job.uploadSize)} · Saved report source` : "CSV file · Upload one time only"}</small></div>{file && <CheckCircle2 className="file-check" />}</div>
        <div className="last-processed"><Clock3 size={18} /><div><small>Last Processed</small><b>{job?.completedAt ? new Date(job.completedAt).toLocaleString("en-IN") : "Not processed yet"}</b></div></div>
        <button className="outline-btn" onClick={startProcessing} disabled={!file || !connected || status === "uploading" || status === "processing"}><RefreshCw size={15} />{job ? "Reprocess" : "Process CSV"}</button>
      </div>
      {job?.warnings?.length > 0 && status === "done" && <div className="notice-success"><AlertTriangle size={16} />{job.warnings.join(" ")}</div>}
      {(status === "uploading" || status === "processing") && <div className="progress-line"><div><b>{stage || "Processing projection"}</b><strong>{status === "uploading" ? uploadProgress : progress}%</strong></div><div className="track"><i style={{ width: `${status === "uploading" ? uploadProgress : progress}%` }} /></div></div>}
      {error && <div className="error"><AlertTriangle size={17} />{error}</div>}
      {status === "done" && <div className="notice-success"><CheckCircle2 size={17} />All three reports generated successfully. Data will stay saved until you upload a new CSV or choose Clear All Data.</div>}
      <div className="upload-controls"><button className="danger-btn" onClick={clearAllData} disabled={!job || !connected}><Trash2 size={15} />Clear All Data</button><span>Saved locally on this PC · Persists after refresh and browser restart</span></div>
    </section>;
  }
  function ReportCard({ report }) {
    const Icon = report.icon;
    const settings = mailSettings[report.id] || DEFAULT_MAIL[report.id];
    const count = report.id === "morning" ? job?.rowsProcessed : report.id === "security" ? job?.securityTotal : report.id === "cs" ? job?.csGrandTotal : null;
    const generated = Boolean(job?.reportPreviews?.[report.id]);
    return <article className="report-card">
      <div className="report-head"><div className={`report-icon ${report.color}`}><Icon size={25} /></div><div className="report-heading"><h3>{report.title}</h3><p>{report.description}</p></div><span className={`status-tag ${generated ? "ready" : "waiting"}`}><i />{generated ? "Ready" : "Awaiting processor"}</span></div>
      <div className="report-stats"><div><small>Total Shipments</small><strong>{count != null ? Number(count).toLocaleString("en-IN") : "—"}</strong></div><div className="progress-ring"><b>{generated ? "100%" : "—"}</b><small>{generated ? "Processed" : "Pending"}</small></div></div>
      <div className="excel-row"><div><FileSpreadsheet size={21} /><span><b>{report.file}</b><small>{generated ? prettySize(job?.outputSize || 0) : "Excel output pending"}</small></span></div><div className="row-actions"><button title="Preview" onClick={() => setPage(report.id)}><Eye size={17} /></button><button title="Download" onClick={() => generated ? downloadWorkbook(report.id) : setError("Report abhi ready nahi hai.")}><Download size={17} /></button></div></div>
      <div className="recipient-block"><b><Mail size={15} /> Mail Recipients</b><div className="recipient-line"><label>To</label><span>{settings.to.length ? settings.to.join(", ") : "No recipients saved"}</span></div><div className="recipient-line"><label>CC</label><span>{settings.cc.length ? settings.cc.join(", ") : "No CC saved"}</span></div></div>
      <div className="card-actions"><button className="send-btn" onClick={() => sendReportMail(report.id)}><Send size={16} />Send {report.short} Mail</button><button className="settings-btn" onClick={() => openMailSettings(report.id)}><Settings size={16} />Settings</button></div>
    </article>;
  }
  function Dashboard() {
    return <><div className="page-heading"><div><span className="welcome">Welcome back</span><h1>Morning Aging Automation</h1><p>Generate reports from one projection file and send each report separately.</p></div><div className="summary-strip"><div><FileSpreadsheet /><b>{job?.rowsProcessed ? Number(job.rowsProcessed).toLocaleString("en-IN") : "—"}</b><small>Total Shipments</small></div><div><Sun /><b>{job?.rowsProcessed ? Number(job.rowsProcessed).toLocaleString("en-IN") : "—"}</b><small>Morning Aging</small></div><div><Users /><b>{job?.bucketTotals?.CS ?? "—"}</b><small>CS Aging</small></div><div><ShieldCheck /><b>{job?.bucketTotals?.Security ?? "—"}</b><small>Security Aging</small></div></div></div>
      <UploadPanel />
      <div className="section-title"><div><h2>Report Sections</h2><p>Each report has its own Excel output, recipients and send controls.</p></div><span className="small-count">3 REPORTS</span></div>
      <div className="report-grid">{REPORTS.map(report => <ReportCard key={report.id} report={report} />)}</div>
      <div className="dashboard-foot"><ShieldCheck size={16} />CSV processing stays on your own laptop. Saved mail recipients are stored in this browser.</div></>;
  }
  function ReportPage({ report }) {
    const Icon = report.icon;
    const settings = mailSettings[report.id] || DEFAULT_MAIL[report.id];
    const generated = Boolean(job?.reportPreviews?.[report.id]);
    return <><div className="page-heading report-page-heading"><div><span className="welcome">REPORT SECTION</span><h1><Icon className={report.color} />{report.title}</h1><p>{report.description}. This section is independent from the other two reports.</p></div><button className="outline-btn" onClick={() => setPage("dashboard")}><LayoutDashboard size={15} />Dashboard</button></div>
      <div className="detail-grid"><article className="detail-card"><div className="detail-title"><FileSpreadsheet /><div><h2>Excel Report</h2><p>{report.file}</p></div><span className={`status-tag ${generated ? "ready" : "waiting"}`}>{generated ? "Ready" : "Awaiting processor"}</span></div><div className="detail-placeholder">{generated ? <><CheckCircle2 size={28} /><b>Report generated</b><span>Sheet1 contains complete report detail data; Report Summary contains the formatted aging / client-wise totals.</span><button className="primary-btn" onClick={() => downloadWorkbook(report.id)}><Download size={16} />Download Excel</button></> : <><Clock3 size={28} /><b>Report output not available yet</b><span>Each report downloads as its own Excel file. Sheet1 contains the complete matching data rows, and Report Summary contains the formatted report totals.</span></>}</div></article>
      <article className="detail-card"><div className="detail-title"><Mail /><div><h2>Mail Recipients</h2><p>Saved separately for this report</p></div><button className="settings-btn" onClick={() => openMailSettings(report.id)}><Settings size={15} />Edit</button></div><div className="recipient-detail"><label>TO</label><p>{settings.to.length ? settings.to.join(", ") : "No recipient email IDs saved."}</p><label>CC</label><p>{settings.cc.length ? settings.cc.join(", ") : "No CC email IDs saved."}</p></div><button className="send-btn full" onClick={() => sendReportMail(report.id)}><Send size={16} />Send {report.short} Mail</button></article></div>
      {generated && <ReportPreview report={report} />}
    </>;
  }
  function ReportPreview({ report }) {
    const rows = job?.reportPreviews?.[report.id] || [];
    const design = reportDesigns[report.id] || DEFAULT_DESIGN;
    const setDesign = (key, value) => setReportDesigns(prev => ({ ...prev, [report.id]: { ...(prev[report.id] || DEFAULT_DESIGN), [key]: value } }));
    const cellStyle = (kind = "body") => ({
      fontFamily: design.fontFamily, fontSize: `${design.fontSize}px`, padding: `${design.cellPadding}px 9px`,
      border: `${design.borderWidth}px solid ${design.borderColor}`,
      textAlign: kind === "header" ? "center" : (report.id === "cs" ? design.alignment : (kind === "body" ? "center" : "center")),
      background: kind === "header" ? design.headerBg : kind === "grand" ? design.grandBg : kind === "subtotal" ? design.subtotalBg : "#fff",
      color: kind === "header" ? design.headerText : "#263246", fontWeight: kind === "header" || kind === "grand" || kind === "subtotal" ? 700 : 400
    });
    async function saveDesign() {
      if (!connected || !job?.id) { setError("Design Excel aur mail mein apply karne ke liye local processor connect karo."); return; }
      try {
        const response = await localFetch(`${API}/api/jobs/${encodeURIComponent(job.id)}/design`, { method:"POST", headers:{"X-Processor-Token":token,"Content-Type":"application/json"}, body:JSON.stringify({ reportId:report.id, design }) });
        const data = await response.json().catch(()=>({}));
        if (!response.ok) throw new Error(data.error || "Design save nahi hua.");
        setNotice(`${report.short} design saved. Preview, Excel aur email will use this style.`);
        setTimeout(() => setNotice(""), 4000);
      } catch(e) { setError(e.message || "Design save nahi hua."); }
    }
    return <div className="preview-card">
      <div className="preview-title"><b>{report.title} · Spreadsheet Preview</b><span>{rows.length.toLocaleString("en-IN")} rows</span></div>
      <div className="design-toolbar">
        <div className="design-toolbar-heading"><Brush size={16}/><b>Report Design</b><span>Customize preview, Excel & email</span></div>
        <div className="design-controls">
          <label>Header <input aria-label="Header background" type="color" value={design.headerBg} onChange={e=>setDesign("headerBg",e.target.value)}/></label>
          <label>Header text <input aria-label="Header text color" type="color" value={design.headerText} onChange={e=>setDesign("headerText",e.target.value)}/></label>
          <label>Subtotal <input aria-label="Subtotal color" type="color" value={design.subtotalBg} onChange={e=>setDesign("subtotalBg",e.target.value)}/></label>
          <label>Grand total <input aria-label="Grand total color" type="color" value={design.grandBg} onChange={e=>setDesign("grandBg",e.target.value)}/></label>
          <label>Border <input aria-label="Border color" type="color" value={design.borderColor} onChange={e=>setDesign("borderColor",e.target.value)}/></label>
          <label>Border px <select value={design.borderWidth} onChange={e=>setDesign("borderWidth",Number(e.target.value))}><option value="0">None</option><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label>
          <label>Font size <select value={design.fontSize} onChange={e=>setDesign("fontSize",Number(e.target.value))}>{[9,10,11,12,13,14,15,16].map(n=><option key={n} value={n}>{n}px</option>)}</select></label>
          <label>Cell padding <select value={design.cellPadding} onChange={e=>setDesign("cellPadding",Number(e.target.value))}>{[3,5,7,9,11,13].map(n=><option key={n} value={n}>{n}px</option>)}</select></label>
          <label>Font <select value={design.fontFamily} onChange={e=>setDesign("fontFamily",e.target.value)}><option>Arial</option><option>Calibri</option><option>Georgia</option><option>Tahoma</option><option>Verdana</option></select></label>
          {report.id === "cs" && <label>Alignment <select value={design.alignment} onChange={e=>setDesign("alignment",e.target.value)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>}
        </div>
        <div className="design-actions"><button className="outline-btn" onClick={()=>setReportDesigns(prev=>({...prev,[report.id]:{...DEFAULT_DESIGN}}))}>Reset preview</button><button className="primary-btn" onClick={saveDesign}><Save size={15}/>Save design</button></div>
      </div>
      <div className="table-scroll">
        {report.id === "cs" ? <table style={{fontFamily:design.fontFamily,fontSize:`${design.fontSize}px`}}><thead><tr>{["client","Count of waybill_number"].map(h=><th key={h} style={cellStyle("header")}>{h}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}><td style={{...cellStyle(),textAlign:design.alignment}}>{r.client}</td><td style={cellStyle()}>{Number(r.count || 0).toLocaleString("en-IN")}</td></tr>)}<tr className="grand-total"><td style={cellStyle("grand")}>Grand Total</td><td style={cellStyle("grand")}>{Number(job?.csGrandTotal || 0).toLocaleString("en-IN")}</td></tr></tbody></table> : <table style={{fontFamily:design.fontFamily,fontSize:`${design.fontSize}px`}}><thead><tr>{["remark","sr",...AGING,"Grand Total"].map(h=><th key={h} style={cellStyle("header")}>{h}</th>)}</tr></thead><tbody>{rows.map((r,i)=>{const kind=r.isGrand?"grand":r.isSubtotal?"subtotal":"body";return <tr key={i}><td style={cellStyle(kind)}>{r.remark}</td><td style={cellStyle(kind)}>{r.sr}</td>{AGING.map(a=><td key={a} style={cellStyle(kind)}>{r.counts?.[a] ? Number(r.counts[a]).toLocaleString("en-IN") : ""}</td>)}<td style={cellStyle(kind)}>{Number(r.total || 0).toLocaleString("en-IN") || ""}</td></tr>;})}</tbody></table>}
      </div>
      <div className="spreadsheet-note"><FileSpreadsheet size={14}/> Excel-style preview · Saved design also applies to this report's Excel file and email table.</div>
    </div>;
  }

  function SettingsPage({ report }) {
    const Icon = report.icon;
    return <><div className="page-heading"><div><span className="welcome">MAIL SETTINGS</span><h1><Icon className={report.color} />{report.title}</h1><p>Recipients and email template are saved independently for this report.</p></div></div>
      <section className="settings-panel"><div className="settings-form">
        <label>To (Recipients)</label><textarea rows="2" value={mailDraft.to} onChange={e => setMailDraft(v => ({ ...v, to: e.target.value }))} placeholder="Enter email IDs separated by commas" />
        <label>CC</label><textarea rows="2" value={mailDraft.cc} onChange={e => setMailDraft(v => ({ ...v, cc: e.target.value }))} placeholder="Enter CC email IDs separated by commas" />
        <label>Email Subject</label><input value={mailDraft.subject} onChange={e => setMailDraft(v => ({ ...v, subject: e.target.value }))} />
        <label>Email Body</label><textarea rows="7" value={mailDraft.body} onChange={e => setMailDraft(v => ({ ...v, body: e.target.value }))} />
        <p className="template-hint">Use <code>{"{{DATE}}"}</code>, <code>{"{{DATE_LONG}}"}</code>, <code>{"{{REPORT_NAME}}"}</code> and <code>{"{{CENTER}}"}</code> in your template. The formatted spreadsheet-style HTML table is embedded in the email, and the matching Excel workbook is attached automatically.</p>
        <div className="settings-actions"><button className="outline-btn" onClick={() => setPage(report.id)}>Cancel</button><button className="primary-btn" onClick={saveMailSettings}><Save size={16} />Save Settings</button></div>
      </div></section>
      {job?.reportPreviews?.[report.id] && <ReportPreview report={report} />}
    </>;
  }

  return <div className="app-shell"><Header /><div className="app-body"><Sidebar /><main className="main-content">
    {page === "dashboard" && <Dashboard />}
    {page === "reports" && <><div className="page-heading"><div><span className="welcome">ALL REPORTS</span><h1>Report Sections</h1><p>Select a report to view its workbook status and email settings.</p></div></div><div className="report-grid">{REPORTS.map(report => <ReportCard key={report.id} report={report} />)}</div></>}
    {currentReport && !isSettings && <ReportPage report={currentReport} />}
    {isSettings && currentSettingsReport && <SettingsPage report={currentSettingsReport} />}
    {notice && <div className="toast"><CheckCircle2 size={17} />{notice}<button onClick={() => setNotice("")}>×</button></div>}
    <footer><span>PST Reports · Aging & Mail Automation</span><span>Local processing · v2.4.0</span></footer>
  </main></div></div>;
}
createRoot(document.getElementById("root")).render(<App />);
