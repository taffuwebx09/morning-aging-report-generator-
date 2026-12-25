# PST Pulse v2.7.0 — Morning PST Report

## What this release provides
- Vercel-hosted React/Vite dashboard with separate Morning Aging, CS Aging, and Security Aging sections.
- Upload one projection CSV and generate all three reports in one processing run.
- Three separate Excel downloads: Morning_Aging_Report.xlsx, CS_Aging_Report.xlsx, and Security_Aging_Report.xlsx. Each file includes Sheet1 with all matching source rows and a Report Summary sheet; additional Sheet1 tabs are created if the Excel row limit is reached.
- Browser previews styled like a professional spreadsheet, with headers, borders, subtotal rows, and grand totals.
- Report-specific To/CC/subject/body settings saved in the browser.
- Completed report data and workbook persist on the local Windows PC until the user selects **Clear All Data** or processes a new CSV.
- A one-time Windows setup installs a portable Node.js runtime and creates a Desktop shortcut.

## One-time setup on each Windows PC
1. Open the [website](https://morning-aging-report-generator.vercel.app/) and select **Tools**. Download and open **PST-Pulse-Setup-Offline.exe** (64-bit Windows).
2. The graphical installer includes the verified Node.js 24 portable runtime and locked production dependencies, so no npm registry access is needed during setup. It creates the desktop and Start menu shortcuts and shows progress. Internet is required for the initial download, website and Gmail. Administrator permissions are not required for the per-user install; Windows may display an unsigned-app confirmation.
3. Select the approved Google Cloud **Morning Aging Report Desktop** OAuth JSON when prompted on a new PC. Existing configuration is retained. You can skip and configure it by rerunning setup later.
4. Click **Open PST Pulse**. On a new browser, use **PST Pulse - Connection Key** in the Windows Start menu to copy your private processor key and paste it into the website's Processor Offline panel. The key is saved in that browser.
5. On an existing installation, finish processing, downloads and email sends before updating. Setup stages dependencies before replacing the installed processor and preserves the user's report data, credentials and processor key.

## Daily use
1. Double-click **PST Pulse** on the desktop. The local processor starts without a CMD and the Vercel website opens automatically. A verified existing processor is reused.
2. Connect the processor (first browser only), then upload the projection CSV and click **Process CSV**.
3. Morning Aging, CS Aging and Security Aging reports are generated together. Review each report and download its separate workbook.
4. Connect your approved @delhivery.com Gmail account. Open each report's Mail Settings, paste recipients and correct any highlighted invalid entries before saving. To and CC accept bulk copied addresses; duplicate CCs already in To are removed.
5. In the sidebar, open **Default Signature**, paste a formatted signature and save it once for all reports. Upload a logo for reliable embedded inline images.
6. Each report's subject, body, HTML table and corresponding XLSX attachment are preserved. A global signature is appended after the table. Make sure any closing text already in the saved body does not duplicate your new signature.
7. Use **Tools** for setup/update, a sample projection CSV and installation guide.

Logs: `%LOCALAPPDATA%\MorningAging\logs\setup.log` and `processor.log`. No CMD window or VS Code is needed. The desktop installer is unsigned, so review Windows's security prompt and applicable organization policy.

## Gmail OAuth setup (one-time per Windows PC)
- Enable Gmail API in Google Cloud and create a Desktop app OAuth client.
- On first installation, the Windows installer prompts you to select the downloaded OAuth JSON and copies it to `%USERPROFILE%\\.morning-aging-report-processor\\oauth-client.json`. Keep it private; it is not stored in GitHub.
- Add the two approved `@delhivery.com` accounts under OAuth Audience → Test users while the consent screen is in Testing.
- In the dashboard, click **Connect Gmail**, sign in with the Delhivery account, and approve the `gmail.send` permission.
- OAuth tokens are stored locally at `%USERPROFILE%\\.morning-aging-report-processor\\gmail-token.json`. Each employee sends from their own authorized account.
- Existing report generation, report-specific To/CC/subject/body settings, HTML table, and matching Excel attachment remain unchanged.
- Never upload `oauth-client.json`, `gmail-token.json`, or any credential file to GitHub.

## Data retention
- The processor stores the generated workbook and report metadata under the Windows user's `%USERPROFILE%\\.morning-aging-report-processor\\data` directory.
- Refreshing the website, navigating between sections, closing the browser, or reopening it does not clear completed reports.
- Clicking **Clear All Data** deletes the saved workbook and report metadata.
- Processing a new CSV replaces the previous generated report set after a confirmation prompt.
- The source CSV and intermediate cleaned CSV are removed after processing; the three individual report workbooks and compact report summaries remain.
- The local processor must be running to reconnect to the saved local reports and download the workbook.

## CSV requirements and report logic
Required CSV headers:
- `waybill_number`
- `sr`
- `center_aging_bucket`
- `client`

The `remark` column is recommended; if missing, it is added.

- Waybill values are cleaned of commas, backticks, and apostrophes without numeric conversion.
- Morning Aging: existing remark/SR aging summary, preserving the existing report layout and category ordering.
- CS Aging: rows classified with `remark = CS`, grouped by `client`, with `Count of waybill_number` and Grand Total.
- Security Aging: rows classified with `remark = Security`, grouped by `sr`, counted across `0 days` through `>5 days`, with Security subtotal and Grand Total.
- Security SR labels are dynamic; new SR values are included automatically.
- Counts are row counts of non-empty waybills, not distinct AWB counts. Rows with blank or unrecognized aging buckets are excluded from aging totals and included in processing warnings.

## Separate report workbook sheets
Each report downloads as its own `.xlsx` file:
- `Morning_Aging_Report.xlsx`
- `CS_Aging_Report.xlsx`
- `Security_Aging_Report.xlsx`

Each file contains **Sheet1** (complete matching source data) and **Report Summary** (formatted report totals). If a report's detail data exceeds Excel's per-sheet row limit, additional `Sheet1 2`, `Sheet1 3`, etc. tabs are created.

## Performance and limitations
CSV parsing is streamed on the local Node processor. ExcelJS Streaming WorkbookWriter writes the workbook to disk instead of creating a large browser Blob. Performance depends on CPU, RAM, disk space, CSV width/size, and browser download behaviour. Test with the largest operational projection before relying on a production run.

## Security and privacy
- Processor binds only to `127.0.0.1`.
- Local API endpoints require a random processor key stored in the Windows user profile.
- CSV data is processed on the user's own PC; Vercel hosts the frontend only.
- Browser Local Network / Loopback permission may be required for the HTTPS website to access the local processor.
- Do not share the local processor key.

## Local website development
```powershell
npm install
npm run dev
npm run build
```

Vercel settings:
- Framework: Vite
- Build command: `npm run build`
- Output directory: `dist`
- Root directory: `./`

The Vercel frontend build fetches the pinned, Windows-tested offline installer release, verifies its SHA-256 checksum, and serves the executable as a static website asset from `public/downloads`. The user does not need access to GitHub or npm.

## Tests and installer build
- `npm ci`, `npm --prefix local-processor ci`, `npm test`, and `npm run build`.
- `scripts/build-windows.sh` creates the self-contained Windows GUI EXE from the checked-in source (requires Go 1.24+, Python 3 and the checked-in ICO). Set `GO_BIN` if needed. Rebuild whenever processor/installer files change.
- `scripts/generate-icon.py` regenerates the approved multi-size ICO with Pillow; `scripts/generate-guide.py` regenerates the PDF with reportlab.
- The offline installer release workflow checks the PE executable, PowerShell syntax, fully bundled installation, silent launcher, sample report generation and data-preserving update on a Windows runner without sending live mail. The Linux integration tests use isolated temporary home folders and fictional CSVs.
