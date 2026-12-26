import React,{useRef,useState,useEffect} from "react";
import {Mail,CheckCircle2,AlertCircle,X,Plus,Save,ImagePlus,Trash2} from "lucide-react";
import {parseRecipients,validateRecipients} from "../local-processor/recipients.js";
import {sanitizeSignature,plainSignature,MAX_SIGNATURE_LENGTH} from "../local-processor/signature.js";

export function RecipientField({label,field,value,onChange,draft,setDraft}){
  const items=parseRecipients(value);
  const combined=parseRecipients([...value,draft]);
  const valid=combined.filter(x=>x.valid).length;
  const invalid=combined.filter(x=>!x.valid).length;
  // Keep invalid fragments visible: never drop them or guess a corrected address.
  function add(text=draft){
    if (!text.trim()) return;
    onChange(parseRecipients([...value,text]).map(x=>x.value));setDraft("");
  }
  function remove(index){
    onChange(items.filter((_,i)=>i!==index).map(x=>x.value));
  }
  return <div className="recipient-field">
    <div className="recipient-field-heading"><label>{label}</label><div className="recipient-field-actions"><span className="recipient-count">{valid} valid{invalid>0?<b className="invalid-count"> · {invalid} invalid</b>:""}</span><button type="button" className="danger-btn clear-recipients" disabled={!value.length&&!draft} aria-label={`Clear all ${field} email IDs`} onClick={()=>{onChange([]);setDraft("");}}><Trash2 size={14}/>Clear All {field}</button></div></div>
    <div className="recipient-editor">
      <div className="recipient-chips">
        {items.map((item,i)=><span key={item.value+"-"+i} className={"recipient-chip"+(!item.valid?" invalid":"")} title={item.valid?item.value:"Invalid address – remove and enter the correct address"}>{!item.valid&&<AlertCircle size={13}/>}<span>{item.value}</span><button type="button" aria-label={"Remove "+item.value} onClick={()=>remove(i)}><X size={14}/></button></span>)}
      </div>
      <div className="recipient-entry"><textarea aria-label={label+" bulk email addresses"} value={draft} rows={2} placeholder="Paste one or many email addresses" onChange={e=>setDraft(e.target.value)}
        onPaste={e=>{const text=e.clipboardData.getData("text/plain");if(text){e.preventDefault();add(draft?draft+"\n"+text:text);}}}
        onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();add();}}}
        /><button type="button" className="outline-btn" onClick={()=>add()} disabled={!draft.trim()}><Plus size={16}/>Add</button></div>
    </div>
    {invalid>0&&<small className="recipient-error">Correct or remove all red addresses before saving. No email will be sent while any address is invalid.</small>}
  </div>;
}

export function MailSettingsForm({report,draft,setDraft,onSave,onCancel}){
  const [toPending,setToPending]=useState("");
  const [ccPending,setCcPending]=useState("");
  const change=(name,value)=>setDraft(d=>({...d,[name]:value}));
  const allTo=[...draft.to,toPending],allCc=[...draft.cc,ccPending];
  const checked=validateRecipients(allTo,allCc);
  return <section className="settings-panel"><div className="settings-form">
    <RecipientField label="To (Recipients)" field="To" value={draft.to} onChange={v=>change("to",v)} draft={toPending} setDraft={setToPending}/>
    <RecipientField label="CC" field="CC" value={draft.cc} onChange={v=>change("cc",v)} draft={ccPending} setDraft={setCcPending}/>
    <p className="template-hint">Paste from Gmail, Excel or text. Commas, semicolons, tabs and new lines are supported.</p>
    {checked.duplicates.length>0&&<div className="recipient-note">Already in To; duplicate CC entries will be removed on Save: {checked.duplicates.join(", ")}</div>}
    {checked.invalid.length>0&&<div className="error"><AlertCircle size={17}/>{checked.error}</div>}
    {!checked.to.length&&!checked.invalid.length&&<p className="template-hint">Add at least one To recipient before sending email.</p>}
    <label htmlFor="pst-subject">Email Subject</label><input id="pst-subject" value={draft.subject} onChange={e=>change("subject",e.target.value)}/>
    <label htmlFor="pst-body">Email Body</label><textarea id="pst-body" rows={7} value={draft.body} onChange={e=>change("body",e.target.value)}/>
    <p className="template-hint">Use <code>{"{{DATE}}"}</code>, <code>{"{{DATE_LONG}}"}</code>, <code>{"{{REPORT_NAME}}"}</code> and <code>{"{{CENTER}}"}</code> in your template. The matching Excel workbook is attached automatically.</p>
    <div className="settings-actions"><button type="button" className="outline-btn" onClick={onCancel}>Cancel</button><button type="button" className="primary-btn" onClick={()=>{if(onSave(allTo,allCc)){setToPending("");setCcPending("");}else{change("to",parseRecipients(allTo).map(x=>x.value));change("cc",parseRecipients(allCc).map(x=>x.value));setToPending("");setCcPending("");}}}><Save size={16}/>Save Settings</button></div>
  </div></section>;
}
export function SignatureSettings({signature,onSave}){
  const editor=useRef(null);
  const fileInput=useRef(null);
  const [message,setMessage]=useState("");
  const [dirty,setDirty]=useState(false);
  useEffect(()=>{if(editor.current)editor.current.innerHTML=signature;},[signature]);
  function insert(html){
    if (!html) return;
    editor.current.focus();
    document.execCommand("insertHTML",false,html);
    setDirty(true);
  }
  async function insertFile(file){
    if (!file||!/^image\/(png|jpeg|gif|webp)$/.test(file.type)){setMessage("Choose a PNG, JPG, GIF or WebP logo.");return;}
    if(file.size>750_000){setMessage("Choose a logo smaller than 750 KB.");return;}
    const reader=new FileReader();
    reader.onload=()=>{try{insert(sanitizeSignature('<img src="'+reader.result+'" alt="Signature logo" style="max-width: 320px; height:auto">'));setMessage("");}catch(e){setMessage(e.message);}};
    reader.onerror=()=>setMessage("Logo could not be read.");
    reader.readAsDataURL(file);
  }
  async function paste(e){
    e.preventDefault();setMessage("");
    try{
      const html=e.clipboardData.getData("text/html");
      const text=e.clipboardData.getData("text/plain");
      const images=[...e.clipboardData.items].filter(i=>i.kind==="file"&&i.type.startsWith("image/")).map(i=>i.getAsFile());
      const safe=html?sanitizeSignature(html):plainSignature(text);
      if(safe)insert(safe);
      if(images.length&&!/<img\b/i.test(safe))for(const image of images)await insertFile(image);
      if(html&&/<img\b/i.test(html)&&!/<img\b/i.test(safe)&&!images.length)setMessage("The pasted logo uses an unsupported image source. Add the logo separately using Add Logo.");
    }catch(e){setMessage(e.message);}
  }
  function save(){
    try{
      const raw=editor.current.innerHTML;
      if(raw.length>MAX_SIGNATURE_LENGTH)throw new Error("Signature is too large. Use a smaller logo.");
      const safe=sanitizeSignature(raw);
      const clean=safe.replace(/<[^>]+>/g,"").replace(/&nbsp;/g," ").trim()||/<img\b/i.test(safe)?safe:"";
      onSave(clean);editor.current.innerHTML=clean;
      setDirty(false);setMessage(clean?"Default signature saved for all three reports.":"Default signature cleared.");
    }catch(e){setMessage(e.message);}
  }
  return <section className="settings-panel signature-card">
    <div className="signature-title"><Mail size={23}/><h2>Default Email Signature</h2><span className="global-tag">Global</span></div>
    <p>Paste your complete formatted signature here. It will be added after the report table in every email.</p>
    <div className="signature-editor" role="textbox" aria-label="Default email signature" aria-multiline="true" contentEditable suppressContentEditableWarning ref={editor}
      data-placeholder="Copy your formatted Gmail signature and paste it here (Ctrl + V)" onPaste={paste} onInput={()=>{setDirty(true);setMessage("");}}
      onDrop={e=>e.preventDefault()} />
    <small>Formatting, colours, links and logo images are supported. For reliable logo delivery, paste or upload a PNG/JPG directly. A remote image may be blocked by the recipient’s mail client.</small>
    <div className="signature-actions"><input type="file" ref={fileInput} hidden accept="image/png,image/jpeg,image/gif,image/webp" onChange={e=>{insertFile(e.target.files?.[0]);e.target.value="";}}/>
      <button className="outline-btn" type="button" onClick={()=>fileInput.current.click()}><ImagePlus size={16}/>Add Logo</button>
      <button className="outline-btn" type="button" onClick={()=>{editor.current.innerHTML="";setDirty(true);}}>Clear</button>
      <span className="signature-status">{dirty?"Unsaved changes":signature?<><CheckCircle2 size={15}/> Included in all emails</>:"Not configured"}</span>
      <button className="primary-btn" type="button" onClick={save}><Save size={16}/>Save Signature</button></div>
    {message&&<div role="status" className="signature-message">{message}</div>}
  </section>;
}
