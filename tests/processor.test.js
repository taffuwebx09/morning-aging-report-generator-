import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createServer} from "node:net";
import ExcelJS from "../local-processor/node_modules/exceljs/excel.js";
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function freePort(){return await new Promise((resolve,reject)=>{const s=createServer();s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p));});s.once("error",reject);});}
test("local API generates and restores three workbooks; rejects malformed bulk mail before Gmail; safe shutdown", {timeout:60000}, async()=>{
 const home=await mkdtemp(join(tmpdir(),"pst-processor-"));
 const port=await freePort();const base="http://127.0.0.1:"+port;let proc,logs="";
 function start(){proc=spawn(process.execPath,["server.js"],{cwd:new URL("../local-processor/",import.meta.url),env:{...process.env,HOME:home,USERPROFILE:home,PROCESSOR_PORT:String(port)},stdio:["ignore","pipe","pipe"]});for(const stream of [proc.stdout,proc.stderr])stream.on("data",d=>logs+=String(d));}
 async function ready(){for(let i=0;i<100;i++){try{const r=await fetch(base+"/api/health");if(r.ok)return await r.json();}catch{}if(proc.exitCode!==null)throw Error(logs);await delay(150);}throw Error("Processor not ready "+logs);}
 try{
  start();assert.equal((await ready()).version,"2.7.0");
  const token=(await readFile(join(home,".morning-aging-report-processor","token"),"utf8")).trim();
  const headers={"X-Processor-Token":token};
  const csv=await readFile(new URL("../public/downloads/sample-projection.csv",import.meta.url));
  const fd=new FormData();fd.append("file",new Blob([csv],{type:"text/csv"}),"sample-projection.csv");
  const uploaded=await fetch(base+"/api/jobs",{method:"POST",headers,body:fd});assert.equal(uploaded.status,202);
  const {jobId}=await uploaded.json();let job;
  for(let i=0;i<150;i++){const r=await fetch(base+"/api/jobs/"+jobId,{headers});job=await r.json();if(job.status==="completed")break;if(job.status==="error")throw Error(job.error);await delay(150);}
  assert.equal(job?.status,"completed",logs);assert.equal(job.rowsProcessed,6);assert.equal(job.csGrandTotal,2);assert.equal(job.securityTotal,2);
  const jsonHeaders={...headers,"Content-Type":"application/json"};
  for(const [id,count] of [["morning",6],["cs",2],["security",2]]){
   const tr=await fetch(base+"/api/jobs/"+jobId+"/ticket",{method:"POST",headers:jsonHeaders,body:JSON.stringify({reportId:id})});assert.equal(tr.status,200);
   const {url}=await tr.json();const download=await fetch(url);assert.equal(download.status,200);
   const wb=new ExcelJS.Workbook();await wb.xlsx.load(Buffer.from(await download.arrayBuffer()));
   assert.ok(wb.getWorksheet("Sheet1"),id);assert.ok(wb.getWorksheet("Report Summary"),id);assert.equal(wb.getWorksheet("Sheet1").rowCount,count+1,id);
   const invalid=await fetch(base+"/api/jobs/"+jobId+"/send",{method:"POST",headers:jsonHeaders,body:JSON.stringify({reportId:id,to:["name@example.com","broken"],cc:["cc@example.com"]})});
   assert.equal(invalid.status,400);assert.match((await invalid.json()).error,/To: broken/);
   const valid=await fetch(base+"/api/jobs/"+jobId+"/send",{method:"POST",headers:jsonHeaders,body:JSON.stringify({reportId:id,to:["name@example.com","nancy@example.com"],cc:["cc@example.com"],signature:"<b>Regards</b>"})});
   assert.equal(valid.status,503,"Valid bulk mail reaches Gmail configuration check, not validation.");
  }
  const stop=await fetch(base+"/api/maintenance/shutdown",{method:"POST",headers});assert.equal(stop.status,200);await new Promise(r=>proc.once("exit",r));
  start();await ready();const state=await fetch(base+"/api/state",{headers});const saved=await state.json();assert.equal(saved.id,jobId);assert.equal(saved.rowsProcessed,6);
 }finally{if(proc&&proc.exitCode===null){proc.kill();await new Promise(r=>proc.once("exit",r));}await rm(home,{recursive:true,force:true});}
});
