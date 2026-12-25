import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {parseRecipients,validateRecipients} from "../local-processor/recipients.js";
import {sanitizeSignature,signatureForMail} from "../local-processor/signature.js";
import {buildReportMessage} from "../local-processor/mail-message.js";
const pixel="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1t0AAAAASUVORK5CYII=";
test("bulk paste preserves n characters, case and dots; all supported separators",()=>{
 const r=validateRecipients('ansari.n@example.com\nname.surname@example.com; nancy@example.com, next@example.com\tlast@example.com  another@example.com',[]);
 assert.equal(r.ok,true);assert.deepEqual(r.to,["ansari.n@example.com","name.surname@example.com","nancy@example.com","next@example.com","last@example.com","another@example.com"]);
});
test("Gmail display names and duplicate To/CC handling",()=>{
 const r=validateRecipients('"Doe, Jane" <jane@example.com>, John Smith <john@example.com>, JANE@example.com',"Jane@example.com; support@example.com");
 assert.equal(r.ok,true);assert.deepEqual(r.to,["jane@example.com","john@example.com"]);assert.deepEqual(r.cc,["support@example.com"]);assert.deepEqual(r.duplicates,["Jane@example.com"]);
});
test("legacy corrupted fragments, spaces in address and missing To block the entire send",()=>{
 const r=validateRecipients(["a","ja","a.si","gh@example.com"],"team@example.com");
 assert.equal(r.ok,false);assert.equal(r.invalid.length,3);assert.ok(r.error.includes("To: a"));
 assert.equal(validateRecipients("john .doe@example.com","").ok,false);
 assert.equal(validateRecipients("","cc@example.com").ok,false);
 assert.equal(validateRecipients("a@example.com","bad").ok,false);
});
test("reject header injection, malformed names, trailing dots and punctuation",()=>{
 for(const v of ["x@example.com\r\nBcc: y@example.com","a..b@example.com","a@example..com","a@example.com>","a@example.com Name <b@example.com>","a@ex\\ample.com","a@example.com\n<script>"]) assert.equal(validateRecipients(v,[]).ok,false,v);
 assert.equal(parseRecipients("one@example.com; ;\n").length,1);
});
test("signature preserves styles, links and safe logo but strips executable HTML",()=>{
 const r=sanitizeSignature('<p style="color:#d84836;font-weight:700;background-image:url(javascript:bad)" onclick="bad()">Regards</p><a href="https://example.com">Link</a><img src="data:image/png;base64,'+pixel+'" onerror="bad()"><script>alert(1)</script><img src="data:image/svg+xml;base64,abc"><img src="javascript:alert(1)">');
 assert.match(r,/color:#d84836;font-weight:700/);assert.match(r,/href="https:\/\/example.com"/);assert.match(r,/data:image\/png/);assert.doesNotMatch(r,/onerror|onclick|script|javascript|image\/svg|background-image/);
 const mail=signatureForMail(r,()=>"test-logo");assert.match(mail.html,/cid:test-logo@pst-pulse.local/);assert.equal(mail.attachments.length,1);assert.equal(mail.attachments[0].cid,"test-logo@pst-pulse.local");
});
test("offline MIME includes all To and CC, one inline signature image, and the original workbook bytes",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"pst-mime-"));
 try{
  const file=join(dir,"Morning_Aging_Report.xlsx");const bytes=Buffer.from("fictional workbook bytes");await writeFile(file,bytes);
  const {raw,signatureImages}=await buildReportMessage({from:"sender@example.com",to:["name@example.com","other@example.com"],cc:["cc@example.com"],subject:"Report | 25/12/2026",text:"Report summary",html:"<table><tr><td>Report summary</td></tr></table>",signature:'<b>Best Regards</b><img src="data:image/png;base64,'+pixel+'">',filename:"Morning_Aging_Report.xlsx",attachmentPath:file});
  const mime=Buffer.from(raw,"base64url").toString();
  assert.match(mime,/To: name@example.com, other@example.com/);assert.match(mime,/Cc: cc@example.com/);assert.match(mime,/Content-ID: <[^>]+@pst-pulse.local>/);assert.match(mime,/Morning_Aging_Report.xlsx/);assert.match(mime,new RegExp(bytes.toString("base64")));assert.equal(signatureImages,1);assert.equal((mime.match(/Best Regards/g)||[]).length>=1,true);
 }finally{await rm(dir,{recursive:true,force:true});}
});
