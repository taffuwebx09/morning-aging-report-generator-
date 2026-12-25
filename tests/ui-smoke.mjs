import {chromium} from "playwright";
import assert from "node:assert/strict";
const base=process.env.PST_TEST_URL||"http://127.0.0.1:4178";
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PST_CHROMIUM_PATH?{executablePath:process.env.PST_CHROMIUM_PATH,args:["--no-sandbox"]}:{})});
 const page=await browser.newPage({viewport:{width:1440,height:950}});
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
 assert.deepEqual(errors,[]);
 console.log("UI passed: bulk chips, invalid blocking, duplicate handling, signature paste/save/reload, all download links");
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
