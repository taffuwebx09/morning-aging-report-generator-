# PST Reports v2.6.0 — Three Aging Reports & Portable Windows Processor

## What this release provides
- Vercel-hosted React/Vite dashboard with separate Morning Aging, CS Aging, and Security Aging sections.
- Upload one projection CSV and generate all three reports in one processing run.
- Three separate Excel downloads: Morning_Aging_Report.xlsx, CS_Aging_Report.xlsx, and Security_Aging_Report.xlsx. Each file includes Sheet1 with all matching source rows and a Report Summary sheet; additional Sheet1 tabs are created if the Excel row limit is reached.
- Browser previews styled like a professional spreadsheet, with headers, borders, subtotal rows, and grand totals.
- Report-specific To/CC/subject/body settings saved in the browser.
- Completed report data and workbook persist on the local Windows PC until the user selects **Clear All Data** or processes a new CSV.
- A one-time Windows setup installs a portable Node.js runtime and creates a Desktop shortcut.

## One-time setup on each Windows PC
1. Download and extract the complete project ZIP.
2. Double-click `INSTALL_WINDOWS.bat` in the project root (or run `desktop-installer\\Setup.bat`). When prompted, select the Google Cloud **Morning Aging Report Desktop** OAuth JSON file. The installer validates it and copies it into your private Windows profile folder automatically.
3. Allow setup to download the current Node.js 26 LTS Windows x64 ZIP from nodejs.org and verify its SHA-256 checksum.
4. Setup installs the portable runtime under `%LOCALAPPDATA%\\MorningAging\\runtime`, processor files under `%LOCALAPPDATA%\\MorningAging\\processor`, and creates a Desktop shortcut.

Internet is needed during first setup to download Node.js and npm dependencies. Node.js is not installed globally and VS Code is not required.

## Daily use
1. Double-click **Start Morning Aging Processor** on the Desktop.
2. Keep the CMD window open. It displays the local processor key.
3. Open the Vercel website and connect the processor. Paste the key once; it is saved for this PC.
4. Upload one projection CSV and click **Process CSV**.
5. Morning Aging, CS Aging, and Security Aging reports are generated together.
6. Open any report section to inspect its spreadsheet-style preview and download that report's separate Excel file.
7. Click **Connect Gmail** and authorize the `@delhivery.com` account on this PC.
8. Use each report's own To/CC settings. Each email is sent through the connected Gmail account and contains the formatted HTML table plus that report's XLSX workbook.
9. Keep the CMD window running while using the dashboard and downloading the workbook.

## Gmail OAuth setup (one-time per Windows PC)
- Enable Gmail API in Google Cloud and create a Desktop app OAuth client.
- The Windows installer prompts you to select the downloaded OAuth JSON and copies it to `%USERPROFILE%\\.morning-aging-report-processor\\oauth-client.json`. Keep it private; it is not stored in GitHub.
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

The desktop installer is separate and is not required for the Vercel frontend build.
