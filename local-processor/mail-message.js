import nodemailer from "nodemailer";
import { randomUUID } from "node:crypto";
import { signatureForMail } from "./signature.js";

// Generate complete MIME locally. Transport never sends; only the existing Gmail API sends.
export async function buildReportMessage({from,to,cc,subject,text,html,signature,filename,attachmentPath}) {
  const sign = signatureForMail(signature || "",randomUUID);
  const transport = nodemailer.createTransport({streamTransport:true,buffer:true,newline:"windows",disableFileAccess:false,disableUrlAccess:true});
  const info = await transport.sendMail({
    from,to,cc,subject,
    text:text+(sign.text?"\n\n"+sign.text:""),
    html:html+(sign.html?'<div style="margin-top:20px">'+sign.html+'</div>':""),
    attachments:[...sign.attachments,{filename,path:attachmentPath,contentType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}],
    disableUrlAccess:true
  });
  return {raw:info.message.toString("base64url"),signatureImages:sign.attachments.length};
}
