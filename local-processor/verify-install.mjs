// Offline preflight: verify every runtime dependency can load without starting a server or accessing credentials.
import assert from "node:assert/strict";
const modules = ["csv-parse","exceljs","express","googleapis","multer","nodemailer","sanitize-html"];
for (const name of modules) assert.ok(await import(name), `Missing dependency: ${name}`);
console.log("Bundled processor dependencies verified.");
