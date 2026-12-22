import express from "express";
import multer from "multer";
import { parse } from "csv-parse";
import ExcelJS from "exceljs";
import { createReadStream, createWriteStream } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { google } from "googleapis";
import { once } from "node:events";
import { finished } from "node:stream/promises";

const HOST = "127.0.0.1";
const PORT = Number(process.env.PROCESSOR_PORT || 47831);
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 5 * 1024 ** 3);
const MAX_DATA_ROWS = 1_048_575;
const RETENTION_MS = 30 * 60 * 1000;
const ROOT = path.join(os.homedir(), ".morning-aging-report-processor", "data");
const UPLOADS = path.join(ROOT, "uploads");
const ACTIVE_STATE = path.join(ROOT, "active-job.json");
const CREDENTIAL_DIR = path.join(os.homedir(), ".morning-aging-report-processor");
const TOKEN_FILE = path.join(CREDENTIAL_DIR, "token");
const GMAIL_CLIENT_FILE = path.join(CREDENTIAL_DIR, "oauth-client.json");
const GMAIL_TOKEN_FILE = path.join(CREDENTIAL_DIR, "gmail-token.json");
const GMAIL_REDIRECT_URI = `http://localhost:${PORT}/oauth2callback`;
const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.send";
let pendingGmailState = "";

const AGING = ["0 days", "1 days", "2 days", "3 days", "4 days", "5 days", ">5 days"];
const PRIMARY = ["OPS", "CS", "Security"];
const OPS_SR = new Set(["added to bag", "re-attempt at rcn"]);
const CS_SR = new Set([
  "on hold. finance embargo",
  "on hold. recipient unable to accept delivery",
  "seller/cwh permanently closed",
  "brand box"
]);
const SECURITY_SR = new Set([
  "package missing in audit",
  "short bag",
  "short shipment",
  "under security investigation",
  "barcode/qr mismatch"
]);

const jobs = new Map();
const tickets = new Map();
const cleanupTimers = new Map();
let processorToken = "";

const app = express();
app.disable("x-powered-by");

function cors(req, res, next) {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Processor-Token");
  res.setHeader("Access-Control-Max-Age", "600");
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
}
app.use(cors);
app.use(express.json({ limit: "1mb" }));

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function auth(req, res, next) {
  if (!safeEqual(req.get("X-Processor-Token") || "", processorToken)) {
    return res.status(401).json({ error: "Local processor key incorrect hai. Terminal se key dobara copy karo." });
  }
  next();
}
function norm(v) { return String(v ?? "").trim().replace(/\s+/g, " "); }
function key(v) { return norm(v).toLowerCase(); }
function cleanWaybill(v) { return String(v ?? "").replace(/[`,']/g, "").trim(); }
function keepOrNormalizeRemark(v) {
  const raw = String(v ?? "");
  const x = norm(raw);
  if (/^ops$/i.test(x)) return "OPS";
  if (/^cs$/i.test(x)) return "CS";
  if (/^security$/i.test(x)) return "Security";
  return raw;
}
function classify(sr, oldRemark) {
  const s = key(sr);
  if (OPS_SR.has(s)) return "OPS";
  if (CS_SR.has(s)) return "CS";
  if (SECURITY_SR.has(s)) return "Security";
  return keepOrNormalizeRemark(oldRemark);
}
function agingBucket(v) {
  const x = key(v);
  const map = {
    "0":"0 days","0 day":"0 days","0 days":"0 days",
    "1":"1 days","1 day":"1 days","1 days":"1 days",
    "2":"2 days","2 day":"2 days","2 days":"2 days",
    "3":"3 days","3 day":"3 days","3 days":"3 days",
    "4":"4 days","4 day":"4 days","4 days":"4 days",
    "5":"5 days","5 day":"5 days","5 days":"5 days",
    ">5 days":">5 days","> 5 days":">5 days","more than 5 days":">5 days"
  };
  return map[x] || null;
}
function csvCell(v) {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
async function writeBackpressure(stream, chunk) {
  if (stream.write(chunk)) return;
  await once(stream, "drain");
}
function safeFileBase(name) {
  return path.basename(name || "projection.csv").replace(/\.csv$/i, "")
    .replace(/[^a-zA-Z0-9._ -]/g, "_").trim().slice(0, 90) || "projection";
}
function update(job, patch) { Object.assign(job, patch, { updatedAt: Date.now() }); }

async function parseCsvAndAggregate(job, inputPath, cleanedPath) {
  let headers;
  let waybillHeader, srHeader, agingHeader, remarkHeader, clientHeader;
  let rows = 0, counted = 0, blankWaybills = 0, unmappedAging = 0;
  const groups = new Map();
  const csClients = new Map();
  const bucketTotals = { OPS: 0, CS: 0, Security: 0 };
  const output = createWriteStream(cleanedPath, { encoding: "utf8" });
  // The cleaned intermediate CSV MUST start with its header row.
  // The workbook export pass uses columns:true and depends on this first row.
  let cleanedHeaderWritten = false;
  const input = createReadStream(inputPath);
  const parser = parse({
    bom: true,
    columns(rawHeaders) {
      const normalized = rawHeaders.map((v, i) => {
        const h = String(v ?? "").trim();
        return h || `column_${i + 1}`;
      });
      const seen = new Set();
      for (const h of normalized) {
        const k = key(h);
        if (seen.has(k)) throw new Error(`Duplicate CSV header "${h}". Please correct the CSV header row.`);
        seen.add(k);
      }
      headers = [...normalized];
      const map = new Map(headers.map(h => [key(h), h]));
      const missing = ["waybill_number", "sr", "center_aging_bucket", "client"].filter(h => !map.has(h));
      if (missing.length) {
        const e = new Error(`Missing required CSV column(s): ${missing.join(", ")}.`);
        e.code = "MISSING_COLUMNS";
        throw e;
      }
      waybillHeader = map.get("waybill_number");
      srHeader = map.get("sr");
      agingHeader = map.get("center_aging_bucket");
      remarkHeader = map.get("remark");
      clientHeader = map.get("client");
      if (!remarkHeader) {
        remarkHeader = "remark";
        headers.push("remark");
      }
      return normalized;
    },
    skip_empty_lines: true,
    relax_column_count: true,
    trim: false
  });

  let sourceBytes = 0;
  const totalBytes = Math.max(1, (await fs.stat(inputPath)).size);
  let lastProgress = 0;
  input.on("data", chunk => {
    sourceBytes += chunk.length;
    if (Date.now() - lastProgress > 250) {
      const fraction = Math.min(1, sourceBytes / totalBytes);
      update(job, { progress: Math.min(62, 4 + Math.floor(fraction * 58)), stage: "Streaming CSV · Cleaning waybills · Calculating aging totals" });
      lastProgress = Date.now();
    }
  });
  input.on("error", e => parser.destroy(e));
  input.pipe(parser);

  try {
    for await (const record of parser) {
      if (!cleanedHeaderWritten) {
        await writeBackpressure(output, headers.map(csvCell).join(",") + "\r\n");
        cleanedHeaderWritten = true;
      }
      rows += 1;
      record[waybillHeader] = cleanWaybill(record[waybillHeader]);
      const waybill = record[waybillHeader];
      const sr = norm(record[srHeader]);
      const remark = classify(sr, record[remarkHeader]);
      record[remarkHeader] = remark;
      if (remark === "CS" && waybill) {
        const client = norm(record[clientHeader]) || "(Blank client)";
        csClients.set(client, (csClients.get(client) || 0) + 1);
      }

      if (!waybill) {
        blankWaybills += 1;
      } else {
        counted += 1;
        const bucket = agingBucket(record[agingHeader]);
        if (!bucket) {
          unmappedAging += 1;
        } else {
          if (Object.hasOwn(bucketTotals, remark)) bucketTotals[remark] += 1;
          let bySr = groups.get(remark);
          if (!bySr) { bySr = new Map(); groups.set(remark, bySr); }
          let item = bySr.get(sr);
          if (!item) {
            item = { remark: "", sr, counts: Object.fromEntries(AGING.map(a => [a, 0])), total: 0 };
            bySr.set(sr, item);
          }
          item.counts[bucket] += 1;
          item.total += 1;
        }
      }

      const line = headers.map(h => csvCell(record[h])).join(",") + "\r\n";
      await writeBackpressure(output, line);
      if (rows % 10000 === 0) update(job, { rowsProcessed: rows });
    }
    // Also write headers for a header-only CSV (zero data records).
    if (headers && !cleanedHeaderWritten) {
      await writeBackpressure(output, headers.map(csvCell).join(",") + "\r\n");
      cleanedHeaderWritten = true;
    }
    output.end();
    await finished(output);
  } catch (e) {
    input.destroy();
    parser.destroy();
    output.destroy();
    throw e;
  }

  if (!headers) throw new Error("CSV empty hai ya header row nahi mili.");
  const reportRows = [];
  const grand = { remark: "Grand Total", sr: "", counts: Object.fromEntries(AGING.map(a => [a, 0])), total: 0, isGrand: true };
  const others = [...groups.keys()].filter(r => !PRIMARY.includes(r)).sort((a,b) => a.localeCompare(b));
  const remarks = [...PRIMARY, ...others];
  for (const remark of remarks) {
    const bySr = groups.get(remark) || new Map();
    const subtotal = { remark, sr: "", counts: Object.fromEntries(AGING.map(a => [a, 0])), total: 0, isSubtotal: true };
    const detailRows = [...bySr.values()].sort((a,b) => a.sr.localeCompare(b.sr, undefined, { numeric: true, sensitivity: "base" }));
    for (const item of detailRows) {
      reportRows.push({ ...item, remark: "" });
      for (const a of AGING) {
        subtotal.counts[a] += item.counts[a];
        grand.counts[a] += item.counts[a];
      }
      subtotal.total += item.total;
      grand.total += item.total;
    }
    reportRows.splice(reportRows.length - detailRows.length, 0, subtotal);
  }
  reportRows.push(grand);

  const warnings = [];
  if (unmappedAging) warnings.push(`${unmappedAging.toLocaleString("en-IN")} waybills have blank or unrecognized center_aging_bucket; excluded from aging totals.`);
  if (blankWaybills) warnings.push(`${blankWaybills.toLocaleString("en-IN")} rows have empty waybill_number and were not counted.`);
  if (others.length) warnings.push(`Other existing remark groups were preserved: ${others.slice(0, 10).join(", ")}${others.length > 10 ? "…" : ""}.`);
  const csRows = [...csClients.entries()].map(([client, count]) => ({ client, count }))
    .sort((a, b) => b.count - a.count || a.client.localeCompare(b.client, undefined, { sensitivity: "base" }));
  const csGrandTotal = csRows.reduce((sum, item) => sum + item.count, 0);
  const securityGroups = groups.get("Security") || new Map();
  const securityRows = [];
  const securitySubtotal = { remark: "Security", sr: "", counts: Object.fromEntries(AGING.map(a => [a, 0])), total: 0, isSubtotal: true };
  const securityDetails = [...securityGroups.values()].sort((a,b) => a.sr.localeCompare(b.sr, undefined, { numeric: true, sensitivity: "base" }));
  for (const item of securityDetails) {
    securityRows.push({ ...item, remark: "" });
    for (const bucket of AGING) securitySubtotal.counts[bucket] += item.counts[bucket];
    securitySubtotal.total += item.total;
  }
  const securityGrand = { remark: "Grand Total", sr: "", counts: { ...securitySubtotal.counts }, total: securitySubtotal.total, isGrand: true };
  securityRows.unshift(securitySubtotal); securityRows.push(securityGrand);
  return { headers, rows, counted, blankWaybills, unmappedAging, bucketTotals, reportRows, csRows, csGrandTotal, securityRows, warnings };
}


const DEFAULT_REPORT_DESIGN = { headerBg:"#dce7f6", headerText:"#203b61", borderColor:"#a9bad2", borderWidth:1, fontSize:12, cellPadding:7, subtotalBg:"#dceaf8", grandBg:"#bbd5f2", fontFamily:"Arial", alignment:"center" };
function normalizeReportDesign(input = {}) {
  const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value) : fallback;
  const number = (value, fallback, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) ? Number(value) : fallback));
  const font = ["Arial","Calibri","Georgia","Tahoma","Verdana"].includes(input.fontFamily) ? input.fontFamily : DEFAULT_REPORT_DESIGN.fontFamily;
  const alignment = ["left","center","right"].includes(input.alignment) ? input.alignment : "center";
  return {
    headerBg:color(input.headerBg,DEFAULT_REPORT_DESIGN.headerBg), headerText:color(input.headerText,DEFAULT_REPORT_DESIGN.headerText),
    borderColor:color(input.borderColor,DEFAULT_REPORT_DESIGN.borderColor), borderWidth:number(input.borderWidth,1,0,3),
    fontSize:number(input.fontSize,12,9,16), cellPadding:number(input.cellPadding,7,3,13),
    subtotalBg:color(input.subtotalBg,DEFAULT_REPORT_DESIGN.subtotalBg), grandBg:color(input.grandBg,DEFAULT_REPORT_DESIGN.grandBg),
    fontFamily:font, alignment
  };
}
function argb(hex) { return `FF${String(hex).replace("#","").toUpperCase()}`; }
async function applyReportDesign(filePath, input) {
  const d = normalizeReportDesign(input);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.getWorksheet("Report Summary") || workbook.worksheets[0];
  if (!sheet) throw new Error("Report worksheet missing.");
  sheet.eachRow({ includeEmpty:true }, (row, rowNo) => {
    const first = String(row.getCell(1).value ?? "").trim();
    const isGrand = first.toLowerCase() === "grand total";
    const isSubtotal = !isGrand && ["OPS","CS","Security"].includes(first);
    row.height = rowNo === 1 ? Math.max(22, d.cellPadding * 2 + 8) : Math.max(18, d.cellPadding * 2 + 5);
    row.eachCell({ includeEmpty:true }, cell => {
      const fill = rowNo === 1 ? d.headerBg : isGrand ? d.grandBg : isSubtotal ? d.subtotalBg : null;
      cell.font = { name:d.fontFamily, size:d.fontSize, bold:rowNo === 1 || isGrand || isSubtotal, color:{argb:argb(rowNo === 1 ? d.headerText : "#263246")} };
      if (fill) cell.fill = { type:"pattern", pattern:"solid", fgColor:{argb:argb(fill)} };
      cell.alignment = { vertical:"middle", horizontal:rowNo === 1 ? "center" : (sheet.columnCount === 2 ? d.alignment : (cell.col >= 3 ? "right" : "left")), wrapText:false };
      if (d.borderWidth === 0) cell.border = {};
      else {
        const style = d.borderWidth === 1 ? "thin" : d.borderWidth === 2 ? "medium" : "thick";
        cell.border = { top:{style,color:{argb:argb(d.borderColor)}}, bottom:{style,color:{argb:argb(d.borderColor)}}, left:{style,color:{argb:argb(d.borderColor)}}, right:{style,color:{argb:argb(d.borderColor)}} };
      }
    });
  });
  await workbook.xlsx.writeFile(filePath);
  return d;
}

function formatHeader(row) {
  row.height = 24;
  row.eachCell(cell => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, name: "Aptos", size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF203B61" } };
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = { bottom: { style: "thin", color: { argb: "FF9DB4D0" } } };
  });
}
function formatTotal(row, grand = false) {
  row.height = 21;
  row.eachCell({ includeEmpty: true }, cell => {
    cell.font = { bold: true, color: { argb: "FF172C49" }, name: "Aptos", size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: grand ? "FFBBD5F2" : "FFDCEAF8" } };
    cell.alignment = { vertical: "middle" };
    cell.border = { top: { style: "thin", color: { argb: "FF9BB4D2" } }, bottom: { style: "thin", color: { argb: "FF9BB4D2" } } };
  });
}

async function createWorkbook(job, cleanedPath, outputPath, summary) {
  update(job, { progress: 68, stage: "Streaming Excel workbook · Writing report sheet" });
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: outputPath,
    useStyles: true,
    useSharedStrings: false,
    zip: { zlib: { level: 1 } }
  });
  workbook.creator = "Morning Aging Report Generator";
  workbook.created = new Date();

  const report = workbook.addWorksheet("Morning Aging Report", { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
  report.columns = [{ width: 16 }, { width: 48 }, ...AGING.map(() => ({ width: 12 })), { width: 15 }];
  const header = report.addRow(["remark", "sr", ...AGING, "Grand Total"]);
  formatHeader(header);
  header.commit();
  for (const item of summary.reportRows) {
    const row = report.addRow([item.remark, item.sr, ...AGING.map(a => item.counts[a] || null), item.total || null]);
    if (item.isSubtotal || item.isGrand) formatTotal(row, Boolean(item.isGrand));
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.alignment = { horizontal: col >= 3 ? "right" : "left", vertical: "middle" };
      if (col >= 3) cell.numFmt = "#,##0";
      if (!item.isSubtotal && !item.isGrand) cell.border = { bottom: { style: "hair", color: { argb: "FFD5DDE8" } } };
    });
    row.commit();
  }
  report.commit();

  const cs = workbook.addWorksheet("CS Aging Report", { views: [{ state: "frozen", ySplit: 1 }] });
  cs.columns = [{ width: 52 }, { width: 22 }];
  const csHeader = cs.addRow(["client", "Count of waybill_number"]); formatHeader(csHeader); csHeader.commit();
  for (const item of summary.csRows) { const row = cs.addRow([item.client, item.count]); row.getCell(2).numFmt = "#,##0"; row.eachCell({ includeEmpty: true }, cell => { cell.alignment = { vertical: "middle", horizontal: "center" }; cell.border = { bottom: { style: "hair", color: { argb: "FFD5DDE8" } } }; }); row.commit(); }
  const csTotal = cs.addRow(["Grand Total", summary.csGrandTotal]); formatTotal(csTotal, true); csTotal.commit(); cs.commit();

  const security = workbook.addWorksheet("Security Aging Report", { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
  security.columns = [{ width: 16 }, { width: 48 }, ...AGING.map(() => ({ width: 12 })), { width: 15 }];
  const secHeader = security.addRow(["remark", "sr", ...AGING, "Grand Total"]); formatHeader(secHeader); secHeader.commit();
  for (const item of summary.securityRows) { const row = security.addRow([item.remark, item.sr, ...AGING.map(a => item.counts[a] || null), item.total || null]); if (item.isSubtotal || item.isGrand) formatTotal(row, Boolean(item.isGrand)); row.eachCell({ includeEmpty: true }, (cell, col) => { cell.alignment = { horizontal: col >= 3 ? "right" : "left", vertical: "middle" }; if (col >= 3) cell.numFmt = "#,##0"; }); row.commit(); }
  security.commit();

  let sheetNo = 1, countInSheet = 0, exportedRows = 0, dataSheet;
  const makeDataSheet = () => {
    const name = sheetNo === 1 ? "Processed Data" : `Processed Data ${sheetNo}`;
    dataSheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    dataSheet.columns = summary.headers.map(h => ({ width: Math.min(34, Math.max(13, String(h).length + 2)) }));
    const r = dataSheet.addRow(summary.headers);
    formatHeader(r);
    r.commit();
    countInSheet = 0;
  };
  makeDataSheet();

  const parser = createReadStream(cleanedPath).pipe(parse({ bom: true, columns: true, skip_empty_lines: true, relax_column_count: true }));
  for await (const record of parser) {
    if (countInSheet >= MAX_DATA_ROWS) {
      dataSheet.commit();
      sheetNo += 1;
      makeDataSheet();
    }
    const values = summary.headers.map(h => String(record[h] ?? ""));
    dataSheet.addRow(values).commit();
    countInSheet += 1;
    exportedRows += 1;
    if (exportedRows % 10000 === 0) {
      const fraction = summary.rows ? exportedRows / summary.rows : 1;
      update(job, { progress: Math.min(98, 70 + Math.floor(fraction * 28)), stage: `Writing Processed Data · ${exportedRows.toLocaleString("en-IN")} rows` });
    }
  }
  dataSheet.commit();
  if (exportedRows !== summary.rows) {
    throw new Error(`Processed Data export row mismatch: CSV read ${summary.rows.toLocaleString("en-IN")} rows but Excel wrote ${exportedRows.toLocaleString("en-IN")} rows. Workbook was not marked complete.`);
  }
  await workbook.commit();
  update(job, { exportedRows, dataSheets: sheetNo });
}


async function createSeparateReportFiles(job, summary, cleanedPath) {
  const reportPaths = {};
  const reports = [
    { id: "morning", name: "Morning_Aging_Report.xlsx", title: "Morning Aging Report", headers: ["remark", "sr", ...AGING, "Grand Total"], rows: summary.reportRows },
    { id: "cs", name: "CS_Aging_Report.xlsx", title: "CS Aging Report", headers: ["client", "Count of waybill_number"], rows: [...summary.csRows, { client: "Grand Total", count: summary.csGrandTotal, isGrand: true }] },
    { id: "security", name: "Security_Aging_Report.xlsx", title: "Security Aging Report", headers: ["remark", "sr", ...AGING, "Grand Total"], rows: summary.securityRows }
  ];

  for (const report of reports) {
    const filePath = path.join(job.dir, report.name);
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      filename: filePath, useStyles: true, useSharedStrings: false,
      zip: { zlib: { level: 1 } }
    });
    workbook.creator = "PST Reports";
    workbook.created = new Date();

    let sheetNo = 1;
    let rowsInSheet = 0;
    let exportedRows = 0;
    const dataSheets = [];
    const makeDataSheet = () => {
      const name = sheetNo === 1 ? "Sheet1" : `Sheet1 ${sheetNo}`;
      const data = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
      data.columns = summary.headers.map(h => ({ width: Math.min(34, Math.max(13, String(h).length + 2)) }));
      const header = data.addRow(summary.headers);
      formatHeader(header);
      header.commit();
      dataSheets.push(data);
      rowsInSheet = 0;
      return data;
    };
    let dataSheet = makeDataSheet();

    const parser = createReadStream(cleanedPath).pipe(parse({
      bom: true, columns: true, skip_empty_lines: true, relax_column_count: true
    }));
    for await (const record of parser) {
      const recordRemark = String(record.remark || "").trim().toLowerCase();
      if (report.id === "cs" && recordRemark !== "cs") continue;
      if (report.id === "security" && recordRemark !== "security") continue;
      if (rowsInSheet >= MAX_DATA_ROWS) {
        dataSheet.commit();
        sheetNo += 1;
        dataSheet = makeDataSheet();
      }
      const values = summary.headers.map(h => String(record[h] ?? ""));
      dataSheet.addRow(values).commit();
      rowsInSheet += 1;
      exportedRows += 1;
    }
    for (const data of dataSheets) data.commit();

    const sheet = workbook.addWorksheet("Report Summary", {
      views: [{ state: "frozen", ySplit: 1, ...(report.id !== "cs" ? { xSplit: 2 } : {}) }]
    });
    sheet.columns = report.id === "cs"
      ? [{ width: 52 }, { width: 24 }]
      : [{ width: 16 }, { width: 48 }, ...AGING.map(() => ({ width: 12 })), { width: 15 }];
    const header = sheet.addRow(report.headers);
    formatHeader(header);
    header.commit();
    for (const item of report.rows) {
      const values = report.id === "cs"
        ? [item.client, item.count]
        : [item.remark, item.sr, ...AGING.map(a => item.counts[a] || null), item.total || null];
      const row = sheet.addRow(values);
      if (item.isSubtotal || item.isGrand) formatTotal(row, Boolean(item.isGrand));
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        cell.alignment = { horizontal: report.id === "cs" ? "center" : (col >= 3 ? "right" : "left"), vertical: "middle" };
        if (report.id === "cs" ? col === 2 : col >= 3) cell.numFmt = "#,##0";
      });
      row.commit();
    }
    sheet.commit();
    await workbook.commit();
    reportPaths[report.id] = filePath;
    console.log(`[job ${job.id}] ${report.name}: ${exportedRows.toLocaleString("en-IN")} detail rows across ${dataSheets.length} Sheet1 tab(s).`);
  }
  return reportPaths;
}

async function cleanupJob(id, delay = RETENTION_MS) {
  const old = cleanupTimers.get(id);
  if (old) clearTimeout(old);
  const timer = setTimeout(async () => {
    const job = jobs.get(id);
    if (job) {
      await fs.rm(job.dir, { recursive: true, force: true }).catch(() => {});
      jobs.delete(id);
    }
    cleanupTimers.delete(id);
    for (const [ticket, item] of tickets) if (item.jobId === id || item.expiresAt < Date.now()) tickets.delete(ticket);
  }, delay);
  timer.unref?.();
  cleanupTimers.set(id, timer);
}

async function processJob(job) {
  const cleanPath = path.join(job.dir, "processed-source.csv");
  const outputPath = path.join(job.dir, "Morning_Aging_Report.xlsx");
  try {
    update(job, { status: "processing", progress: 2, stage: "Starting CSV stream" });
    const summary = await parseCsvAndAggregate(job, job.inputPath, cleanPath);
    update(job, {
      rowsProcessed: summary.rows,
      countedWaybills: summary.counted,
      unmappedAging: summary.unmappedAging,
      bucketTotals: summary.bucketTotals,
      warnings: summary.warnings,
      reportPreview: summary.reportRows,
      reportPreviews: { morning: summary.reportRows, cs: summary.csRows, security: summary.securityRows },
      csGrandTotal: summary.csGrandTotal,
      securityTotal: summary.securityRows.find(row => row.isGrand)?.total || 0
    });
    await createWorkbook(job, cleanPath, outputPath, summary);
    const reportPaths = await createSeparateReportFiles(job, summary, cleanPath);
    const stat = await fs.stat(outputPath);
    update(job, {
      status: "completed", progress: 100, stage: "Excel workbook ready", completedAt: Date.now(),
      outputPath, reportPaths, outputSize: stat.size,
      filename: `${job.fileBase}_Aging_Reports.xlsx`
    });
    await fs.writeFile(ACTIVE_STATE, JSON.stringify({ ...job, inputPath: undefined }), "utf8");
  } catch (e) {
    console.error(`[job ${job.id}]`, e);
    update(job, { status: "error", stage: "Processing failed", error: e.message || "Unknown processor error." });
    cleanupJob(job.id, 5 * 60 * 1000);
  } finally {
    await fs.rm(job.inputPath, { force: true }).catch(() => {});
    await fs.rm(cleanPath, { force: true }).catch(() => {});
  }
}

await fs.mkdir(UPLOADS, { recursive: true });
await fs.mkdir(ROOT, { recursive: true });
await fs.mkdir(CREDENTIAL_DIR, { recursive: true });
try {
  const mailConfig = JSON.parse(await fs.readFile(MAIL_CONFIG_FILE, "utf8"));
  for (const [key, value] of Object.entries(mailConfig)) if (value && !process.env[key]) process.env[key] = String(value);
} catch {}
try {
  processorToken = (await fs.readFile(TOKEN_FILE, "utf8")).trim();
} catch {
  processorToken = crypto.randomBytes(32).toString("hex");
  await fs.writeFile(TOKEN_FILE, processorToken, { mode: 0o600 });
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS),
    filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}-${path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, "_")}`)
  }),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 }
});

app.get("/api/health", (_req, res) => res.json({ ok: true, version: "2.6.0" }));

async function readGmailClient() {
  const data = JSON.parse(await fs.readFile(GMAIL_CLIENT_FILE, "utf8"));
  const c = data.installed || data.web || data;
  if (!c.client_id || !c.client_secret) throw new Error("oauth-client.json mein client_id/client_secret missing hain.");
  return new google.auth.OAuth2(c.client_id, c.client_secret, GMAIL_REDIRECT_URI);
}
async function readGmailSession() {
  try { const saved = JSON.parse(await fs.readFile(GMAIL_TOKEN_FILE, "utf8")); const oauth = await readGmailClient(); oauth.setCredentials(saved.tokens); return { oauth, email:saved.email || "" }; } catch { return null; }
}
app.get("/api/gmail/status", auth, async (_req,res) => { const session = await readGmailSession(); res.json({ connected:Boolean(session), email:session?.email || "" }); });
app.post("/api/gmail/auth-url", auth, async (_req,res) => {
  try { const oauth = await readGmailClient(); pendingGmailState = crypto.randomBytes(24).toString("hex"); const url = oauth.generateAuthUrl({ access_type:"offline", prompt:"consent", scope:[GMAIL_SCOPE], state:pendingGmailState }); res.json({ url }); }
  catch(e) { res.status(503).json({ error:`OAuth setup incomplete: ${e.message}` }); }
});
app.get("/oauth2callback", async (req,res) => {
  const code = String(req.query.code || ""), state = String(req.query.state || "");
  if (!code || !pendingGmailState || !safeEqual(state,pendingGmailState)) return res.status(400).send("Authorization state invalid. Dashboard par Connect Gmail dobara click karein.");
  pendingGmailState = "";
  try {
    const oauth = await readGmailClient(); const result = await oauth.getToken(code); oauth.setCredentials(result.tokens);
    const gmail = google.gmail({ version:"v1", auth:oauth }); const profile = await gmail.users.getProfile({ userId:"me" });
    const email = String(profile.data.emailAddress || "").toLowerCase();
    if (!email.endsWith("@delhivery.com")) return res.status(403).send("Only @delhivery.com accounts are allowed. Close this tab and connect your Delhivery Gmail.");
    await fs.writeFile(GMAIL_TOKEN_FILE,JSON.stringify({email,tokens:result.tokens}),{mode:0o600});
    res.send("<!doctype html><html><body style=\"font:16px Arial;padding:40px\"><h2>Gmail connected successfully</h2><p>Return to Morning Aging Reports. You can close this tab.</p></body></html>");
  } catch(e) { console.error("Gmail OAuth callback failed:",e); res.status(500).send("Gmail connection failed. Return to dashboard and try Connect Gmail again."); }
});
app.delete("/api/gmail/disconnect", auth, async (_req,res) => { await fs.rm(GMAIL_TOKEN_FILE,{force:true}); res.json({ok:true,connected:false}); });
app.get("/api/verify", auth, (_req, res) => res.json({ ok: true }));

app.delete("/api/data", auth, async (_req, res) => {
  for (const timer of cleanupTimers.values()) clearTimeout(timer);
  cleanupTimers.clear(); tickets.clear(); jobs.clear();
  await fs.rm(ACTIVE_STATE, { force: true }).catch(() => {});
  const entries = await fs.readdir(ROOT, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) if (entry.isDirectory() && entry.name !== "uploads") await fs.rm(path.join(ROOT, entry.name), { recursive: true, force: true }).catch(() => {});
  res.json({ ok: true, cleared: true });
});

app.get("/api/state", auth, async (_req, res) => {
  try {
    const saved = JSON.parse(await fs.readFile(ACTIVE_STATE, "utf8"));
    if (saved?.id && saved?.outputPath && await fs.stat(saved.outputPath).then(() => true).catch(() => false)) {
      jobs.set(saved.id, saved);
      const { id, status, progress, stage, originalName, uploadSize, rowsProcessed, countedWaybills, unmappedAging, bucketTotals, warnings, reportPreview, reportPreviews, csGrandTotal, securityTotal, reportDesigns, outputSize, filename, exportedRows, dataSheets, completedAt } = saved;
      return res.json({ id, status, progress, stage, originalName, uploadSize, rowsProcessed, countedWaybills, unmappedAging, bucketTotals, warnings, reportPreview, reportPreviews, csGrandTotal, securityTotal, reportDesigns, outputSize, filename, exportedRows, dataSheets, completedAt });
    }
  } catch {}
  res.json({ job: null });
});

app.post("/api/jobs", auth, upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "CSV file receive nahi hui." });
  if (!/\.csv$/i.test(req.file.originalname)) {
    await fs.rm(req.file.path, { force: true });
    return res.status(400).json({ error: "Only CSV projection files supported hain." });
  }
  for (const timer of cleanupTimers.values()) clearTimeout(timer);
  cleanupTimers.clear(); tickets.clear(); jobs.clear();
  await fs.rm(ACTIVE_STATE, { force: true }).catch(() => {});
  const oldDirs = await fs.readdir(ROOT, { withFileTypes: true }).catch(() => []);
  for (const entry of oldDirs) if (entry.isDirectory() && entry.name !== "uploads") await fs.rm(path.join(ROOT, entry.name), { recursive: true, force: true }).catch(() => {});
  const id = crypto.randomUUID();
  const dir = path.join(ROOT, id);
  try {
    await fs.mkdir(dir, { recursive: true });
    const inputPath = path.join(dir, "input.csv");
    await fs.rename(req.file.path, inputPath);
    const job = {
      id, dir, inputPath, originalName: req.file.originalname, uploadSize: req.file.size,
      fileBase: safeFileBase(req.file.originalname), status: "queued",
      progress: 0, stage: "Queued", rowsProcessed: 0,
      createdAt: Date.now(), updatedAt: Date.now()
    };
    jobs.set(id, job);
    res.status(202).json({ jobId: id });
    setImmediate(() => processJob(job));
  } catch (e) {
    await fs.rm(req.file.path, { force: true }).catch(() => {});
    return res.status(500).json({ error: `Temporary job folder create nahi hua: ${e.message}` });
  }
});

app.get("/api/jobs/:id", auth, (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j) return res.status(404).json({ error: "Job expire ho gaya ya exist nahi karta." });
  const { id, status, progress, stage, originalName, uploadSize, rowsProcessed, countedWaybills, unmappedAging, bucketTotals, warnings, reportPreview, reportPreviews, csGrandTotal, securityTotal, reportDesigns, outputSize, filename, exportedRows, dataSheets, completedAt, error } = j;
  res.json({ id, status, progress, stage, originalName, uploadSize, rowsProcessed, countedWaybills, unmappedAging, bucketTotals, warnings, reportPreview, reportPreviews, csGrandTotal, securityTotal, reportDesigns, outputSize, filename, exportedRows, dataSheets, completedAt, error });
});

app.post("/api/jobs/:id/ticket", auth, (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j || j.status !== "completed" || !j.outputPath) return res.status(409).json({ error: "Workbook abhi ready nahi hai." });
  const reportId = String(req.body?.reportId || "all");
  const filePath = reportId === "all" ? j.outputPath : j.reportPaths?.[reportId];
  if (!filePath || !["all", "morning", "cs", "security"].includes(reportId)) return res.status(404).json({ error: "Requested report file nahi mili." });
  const filename = reportId === "all" ? j.filename : path.basename(filePath);
  const ticket = crypto.randomBytes(24).toString("hex");
  tickets.set(ticket, { jobId: j.id, filePath, filename, expiresAt: Date.now() + 60_000 });
  res.json({ url: `http://${HOST}:${PORT}/api/jobs/${j.id}/download?ticket=${ticket}`, filename });
});

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
function reportEmailTable(reportId, rows, job, inputDesign) {
  const d = normalizeReportDesign(inputDesign);
  const border = d.borderWidth ? `${d.borderWidth}px solid ${d.borderColor}` : "none";
  const base = `border:${border};padding:${d.cellPadding}px 9px;font-family:${d.fontFamily},Arial,sans-serif;font-size:${d.fontSize}px;color:#263246;vertical-align:middle;`;
  const th = `${base}background:${d.headerBg};color:${d.headerText};font-weight:700;text-align:center;`;
  const td = `${base}text-align:center;`;
  if (reportId === "cs") {
    const body = rows.map(r => `<tr><td style="${td}text-align:${d.alignment}">${escapeHtml(r.client)}</td><td style="${td}">${Number(r.count || 0).toLocaleString("en-IN")}</td></tr>`).join("");
    const total = `<tr><td style="${base}background:${d.grandBg};font-weight:700">Grand Total</td><td style="${base}background:${d.grandBg};font-weight:700;text-align:center">${Number(job.csGrandTotal || 0).toLocaleString("en-IN")}</td></tr>`;
    return `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:${d.fontFamily},Arial,sans-serif"><thead><tr><th style="${th}">client</th><th style="${th}">Count of waybill_number</th></tr></thead><tbody>${body}${total}</tbody></table>`;
  }
  const headers = ["remark", "sr", ...AGING, "Grand Total"];
  const head = headers.map(h => `<th style="${th}">${escapeHtml(h)}</th>`).join("");
  const body = rows.map(r => {
    const bg = r.isGrand ? d.grandBg : r.isSubtotal ? d.subtotalBg : "";
    const style = bg ? `background:${bg};font-weight:700;` : "";
    const cells = [r.remark, r.sr, ...AGING.map(a => r.counts?.[a] ? Number(r.counts[a]).toLocaleString("en-IN") : ""), r.total ? Number(r.total).toLocaleString("en-IN") : ""];
    return `<tr>${cells.map(v => `<td style="${td}${style}">${escapeHtml(v)}</td>`).join("")}</tr>`;
  }).join("");
  return `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:${d.fontFamily},Arial,sans-serif"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}


app.post("/api/jobs/:id/design", auth, async (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job || job.status !== "completed") return res.status(409).json({ error:"Reports abhi ready nahi hain." });
  const reportId = String(req.body?.reportId || "");
  if (!["morning","cs","security"].includes(reportId)) return res.status(400).json({ error:"Invalid report section." });
  const filePath = job.reportPaths?.[reportId];
  if (!filePath || !(await fs.stat(filePath).then(() => true).catch(() => false))) return res.status(404).json({ error:"Report Excel file nahi mili." });
  try {
    const design = await applyReportDesign(filePath, req.body?.design || {});
    job.reportDesigns = { ...(job.reportDesigns || {}), [reportId]:design };
    await fs.writeFile(ACTIVE_STATE, JSON.stringify({ ...job, inputPath:undefined }), "utf8");
    res.json({ ok:true, reportId, design });
  } catch(error) {
    console.error("Report design update failed:", error);
    res.status(500).json({ error:`Report design apply nahi hua: ${error.message}` });
  }
});

app.post("/api/jobs/:id/send", auth, async (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job || job.status !== "completed") return res.status(409).json({ error: "Reports abhi ready nahi hain." });
  const reportId = String(req.body?.reportId || "");
  if (!["morning", "cs", "security"].includes(reportId)) return res.status(400).json({ error: "Invalid report section." });
  const reportNames = { morning: "Morning Aging Report", cs: "CS Aging Report", security: "Security Aging Report" };
  const reportRows = job.reportPreviews?.[reportId];
  const attachmentPath = job.reportPaths?.[reportId];
  if (!Array.isArray(reportRows) || !attachmentPath || !(await fs.stat(attachmentPath).then(() => true).catch(() => false))) return res.status(404).json({ error: "Selected report attachment nahi mili." });
  const split = value => (Array.isArray(value) ? value : String(value || "").split(/[;,\n]/)).map(v => String(v).trim()).filter(Boolean);
  const to = split(req.body?.to), cc = split(req.body?.cc);
  const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  if (!to.length || [...to, ...cc].some(v => !validEmail(v))) return res.status(400).json({ error: "Valid To aur CC email addresses enter karo. To mein kam se kam ek email required hai." });
  const now = new Date();
  const dateShort = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).format(now);
  const dateLong = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "long", year: "numeric" }).format(now);
  const centerName = "Surat_Brpc (Gujarat)";
  const replaceTemplate = value => String(value || "")
    .replace(/\{\{DATE\}\}/g, dateShort)
    .replace(/\{\{DATE_LONG\}\}/g, dateLong)
    .replace(/\{\{REPORT_NAME\}\}/g, reportNames[reportId])
    .replace(/\{\{CENTER\}\}/g, centerName);
  const subject = replaceTemplate(req.body?.subject || `${reportNames[reportId]} :: ${centerName} :: {{DATE}}`).trim();
  const bodyText = replaceTemplate(req.body?.body || `Dear Team,\\n\\nPlease find the ${reportNames[reportId]} below. The Excel workbook is attached for your reference.\\n\\nRegards,\\nPST Operations`);
  const design = normalizeReportDesign(req.body?.design || job.reportDesigns?.[reportId] || {});
  const tableHtml = reportEmailTable(reportId, reportRows, job, design);
  const html = `<div style="font-family:${design.fontFamily},Arial,sans-serif;color:#222;font-size:14px;line-height:1.55;max-width:100%">
    <div style="white-space:pre-line;margin:0 0 18px 0">${escapeHtml(bodyText)}</div>
    <div style="margin:0 0 10px 0;font-weight:700;color:#263246">${escapeHtml(reportNames[reportId])}</div>
    <div style="width:100%;overflow-x:auto">${tableHtml}</div>
    <p style="margin:18px 0 0;color:#596579;font-size:12px">Excel workbook attached: ${escapeHtml(path.basename(attachmentPath))}</p>
  </div>`;
  const text = `${bodyText}\\n\\n${reportNames[reportId]}\\nExcel workbook attached: ${path.basename(attachmentPath)}`;
  try {
    const session = await readGmailSession();
    if (!session) return res.status(503).json({ error:"Gmail connected nahi hai. Connect Gmail par click karke apna @delhivery.com account authorize karo." });
    const boundary = "mix-" + crypto.randomBytes(12).toString("hex");
    const alt = "alt-" + crypto.randomBytes(12).toString("hex");
    const filename = path.basename(attachmentPath);
    const attachment = (await fs.readFile(attachmentPath)).toString("base64").match(/.{1,76}/g)?.join("\r\n") || "";
    const mime = [
      `From: ${session.email}`, `To: ${to.join(", ")}`, ...(cc.length ? [`Cc: ${cc.join(", ")}`] : []),
      `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`, "MIME-Version: 1.0",
      `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
      `--${boundary}`, `Content-Type: multipart/alternative; boundary="${alt}"`, "",
      `--${alt}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", Buffer.from(text).toString("base64"),
      `--${alt}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", Buffer.from(html).toString("base64"),
      `--${alt}--`, `--${boundary}`,
      `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; name="${filename}"`,
      "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; filename="${filename}"`, "", attachment, `--${boundary}--`, ""
    ].join("\r\n");
    const raw = Buffer.from(mime).toString("base64url");
    const gmail = google.gmail({ version:"v1", auth:session.oauth });
    const info = await gmail.users.messages.send({ userId:"me", requestBody:{ raw } });
    res.json({ ok:true, messageId:info.data.id, report:reportNames[reportId], recipients:to.length+cc.length, sender:session.email });
  } catch (error) {
    console.error("Mail send failed:", error);
    res.status(502).json({ error: `Email send nahi hua. Gmail reconnect karke dobara try karo. ${error.message || ""}` });
  }
});

app.get("/api/jobs/:id/download", async (req, res) => {
  const ticket = String(req.query.ticket || "");
  const entry = tickets.get(ticket);
  if (!entry || entry.jobId !== req.params.id || entry.expiresAt < Date.now()) return res.status(401).send("Download link expire ho gaya. Website se dobara Download click karo.");
  tickets.delete(ticket);
  const job = jobs.get(req.params.id);
  if (!job || !entry.filePath) return res.status(404).send("Workbook nahi mili. CSV dobara process karo.");
  try {
    const stat = await fs.stat(entry.filePath);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Length", stat.size);
    res.setHeader("Content-Disposition", `attachment; filename="${entry.filename}"`);
    const stream = createReadStream(entry.filePath);
    stream.on("error", e => {
      console.error("Download stream error:", e);
      if (!res.headersSent) res.status(500);
      res.end();
    });
    stream.pipe(res);
  } catch (e) {
    res.status(500).send(`Workbook read nahi hui: ${e.message}`);
  }
});

app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: `CSV upload configured limit ${(MAX_UPLOAD_BYTES / 1024 ** 3).toFixed(1)} GB se badi hai.` });
  }
  console.error(error);
  return res.status(500).json({ error: error.message || "Local processor error." });
});

app.listen(PORT, HOST, () => {
  console.log("\nPST Reports Local Processor v2.6.0 is running.");
  console.log(`Local API: http://${HOST}:${PORT}`);
  console.log("Copy this local processor key into the Vercel website:");
  console.log(`\n${processorToken}\n`);
  console.log("Keep this terminal open until processing and download finish.");
  console.log("Press Ctrl+C to stop.\n");
});
