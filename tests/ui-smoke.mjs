import {chromium} from "playwright";
import assert from "node:assert/strict";
const base=process.env.PST_TEST_URL||"http://127.0.0.1:4178";
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PST_CHROMIUM_PATH?{executablePath:process.env.PST_CHROMIUM_PATH,args:["--no-sandbox"]}:{})});
 const page=await browser.newPage({viewport:{width:1440,height:950},permissions:["clipboard-read","clipboard-write"]});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto(base+"/");await page.locator(".brand-logo").waitFor();
 await page.getByRole("button",{name:"Settings",exact:true}).first().click();
 const to=page.getByRole("textbox",{name:"To (Recipients) bulk email addresses"});
 await to.fill("ansari.n@example.com\nnancy@example.com; third@example.com");
 await page.getByRole("button",{name:"Add",exact:true}).first().click();
 await page.getByRole("textbox",{name:"CC bulk email addresses"}).fill("bad, cc@example.com");
 await page.getByRole("button",{name:"Add",exact:true}).nth(1).click();
 await page.getByRole("button",{name:"Save Settings"}).click();
 assert.equal(await page.locator(".recipient-chip.invalid").count(),1);
 await page.getByRole("button",{name:"Remove bad"}).click();
 await page.getByRole("textbox",{name:"CC bulk email addresses"}).fill("ansari.n@example.com");
 await page.getByRole("button",{name:"Save Settings"}).click(); // Save incorporates pending draft
 const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem("aging-report-mail-settings")).morning);
 assert.deepEqual(stored.to,["ansari.n@example.com","nancy@example.com","third@example.com"]);
 assert.deepEqual(stored.cc,["cc@example.com"]);
 // Clear To (including uncommitted text) without changing CC or persisting until Save.
 const cc=page.getByRole("textbox",{name:"CC bulk email addresses"});
 const clearTo=page.getByRole("button",{name:"Clear all To email IDs",exact:true});
 const clearCc=page.getByRole("button",{name:"Clear all CC email IDs",exact:true});
 await to.fill("uncommitted-to@example.com");
 await clearTo.click();
 assert.equal(await to.inputValue(),"");
 assert.equal(await page.locator(".recipient-field").nth(0).locator(".recipient-chip").count(),0);
 assert.equal(await page.locator(".recipient-field").nth(1).locator(".recipient-chip").count(),1);
 assert.ok(await clearTo.isDisabled());
 assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("aging-report-mail-settings")).morning.to),stored.to);
 await page.getByRole("button",{name:"Save Settings"}).click();
 assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("aging-report-mail-settings")).morning.to),[]);
 assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("aging-report-mail-settings")).morning.cc),stored.cc);
 // Clear CC without touching a replacement To list or the email template.
 await to.fill("new-to@example.com");
 await page.getByRole("button",{name:"Add",exact:true}).first().click();
 await cc.fill("uncommitted-cc@example.com");
 await clearCc.click();
 assert.equal(await cc.inputValue(),"");
 assert.equal(await page.locator(".recipient-field").nth(1).locator(".recipient-chip").count(),0);
 assert.equal(await page.locator(".recipient-field").nth(0).locator(".recipient-chip").count(),1);
 assert.ok(await clearCc.isDisabled());
 await page.getByRole("button",{name:"Save Settings"}).click();
 const updated=await page.evaluate(()=>JSON.parse(localStorage.getItem("aging-report-mail-settings")).morning);
 assert.deepEqual(updated,{...stored,to:["new-to@example.com"],cc:[]});
 // Cancel should discard unsaved Clear All changes.
 await clearTo.click();
 await page.getByRole("button",{name:"Cancel",exact:true}).click();
 await page.getByRole("button",{name:"Edit",exact:true}).click();
 assert.equal(await page.locator(".recipient-field").nth(0).locator(".recipient-chip").count(),1);

 await page.getByRole("button",{name:"Default Signature",exact:true}).click();
 const editor=page.getByRole("textbox",{name:"Default email signature"});
 await editor.evaluate(el=>{const data=new DataTransfer();data.setData("text/html",'<p style="color:#d74733;font-weight:bold">Best Regards,</p><h2>Example Employee</h2><p>Problem Solving Team</p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1t0AAAAASUVORK5CYII="><script>alert(1)</script>');el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));});
 await page.getByRole("button",{name:"Save Signature"}).click();
 let signature=await page.evaluate(()=>localStorage.getItem("pst-pulse-default-signature"));
 assert.ok(signature.includes("Best Regards"));assert.ok(signature.includes("data:image/png"));assert.ok(!signature.includes("<script"));
 await page.reload();await page.getByRole("button",{name:"Default Signature",exact:true}).click();assert.ok((await editor.innerHTML()).includes("Example Employee"));
 await page.getByRole("button",{name:"Tools",exact:true}).click();
 assert.equal(await page.getByRole("link",{name:"Download",exact:true}).count(),3);
 assert.equal(await page.getByRole("heading",{name:"PST Pulse — Install / Update",exact:true}).count(),1);
 assert.equal(await page.locator('a[href="/downloads/PST-Pulse-Setup-Offline.exe"]').count(),1);
 for(const href of await page.getByRole("link",{name:"Download",exact:true}).evaluateAll(nodes=>nodes.map(n=>n.getAttribute("href")))){const r=await page.request.get(base+href);assert.equal(r.status(),200);if(href.endsWith(".exe"))assert.equal((await r.body()).subarray(0,2).toString(),"MZ");}

 // Restore a full CS report through the existing local API; no real email or user data.
 const clientNames=["FTPL SURFACE","FTPL","acda7e-KIRANSFABRIC-do",...Array.from({length:77},(_,i)=>`Example Client ${i+1}`)];
 let csRows=clientNames.map((client,i)=>({client,count:100-i}));
 let sendRequests=0;
 await page.route("http://127.0.0.1:47831/api/**",async route=>{
   const path=new URL(route.request().url()).pathname;
   const explicit={
     "/api/health":{ok:true,version:"2.7.0",product:"pst-pulse"},
     "/api/verify":{ok:true},
     "/api/state":{id:"test-report",status:"completed",rowsProcessed:800,csGrandTotal:800,reportPreviews:{morning:[],security:[],cs:csRows}},
     "/api/gmail/status":{connected:true,email:"test@example.com"}
   };
   if(path.endsWith("/send")) sendRequests++;
   await route.fulfill({status:200,json:explicit[path]||{ok:true},headers:{"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}});
 });
 await page.evaluate(()=>localStorage.setItem("morning-aging-processor-token","test-only-token"));
 await page.reload();
 await page.getByRole("button",{name:"Processor Online",exact:true}).waitFor();
 await page.locator(".sidebar").getByRole("button",{name:"CS Aging",exact:true}).click();
 const copy=page.getByRole("button",{name:"Copy All Client Names",exact:true});
 await copy.click();
 await page.getByRole("status").filter({hasText:"80 client names copied."}).waitFor();
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),clientNames.join("\n"));
 assert.equal(await page.locator(".table-scroll tbody tr").count(),81);
 // Test clear with a saved empty To and Gmail connected: never send.
 await page.getByRole("button",{name:"Edit",exact:true}).click();
 await page.getByRole("textbox",{name:"To (Recipients) bulk email addresses"}).fill("cs@example.com");
 await page.getByRole("textbox",{name:"CC bulk email addresses"}).fill("cs-cc@example.com");
 await page.getByRole("button",{name:"Save Settings"}).click();
 await page.getByRole("button",{name:"Clear all To email IDs"}).click();
 await page.getByRole("button",{name:"Save Settings"}).click();
 const csSaved=await page.evaluate(()=>JSON.parse(localStorage.getItem("aging-report-mail-settings")).cs);
 assert.deepEqual(csSaved.to,[]);assert.deepEqual(csSaved.cc,["cs-cc@example.com"]);
 assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("aging-report-mail-settings")).morning),updated);
 await page.locator(".sidebar").getByRole("button",{name:"CS Aging",exact:true}).click();
 await page.getByRole("button",{name:"Send CS Aging Mail",exact:true}).click();
 await page.getByText("To mein kam se kam ek valid email required hai.",{exact:true}).waitFor();
 assert.equal(sendRequests,0);
 await page.locator(".sidebar").getByRole("button",{name:"Morning Aging",exact:true}).click();
 assert.equal(await copy.count(),0);
 await page.locator(".sidebar").getByRole("button",{name:"Security Aging",exact:true}).click();
 assert.equal(await copy.count(),0);
 csRows=[];
 await page.reload();
 await page.getByRole("button",{name:"Processor Online",exact:true}).waitFor();
 await page.locator(".sidebar").getByRole("button",{name:"CS Aging",exact:true}).click();
 await copy.waitFor();assert.ok(await copy.isDisabled());
 assert.deepEqual(errors,[]);
 console.log("UI passed: bulk chips, invalid blocking, duplicate handling, signature paste/save/reload, all download links, independent recipient clearing, CS client clipboard, empty To send protection");
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
