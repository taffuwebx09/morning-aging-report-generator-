import sanitizeHtml from "sanitize-html";

export const MAX_SIGNATURE_LENGTH = 1_500_000;
const allowedStyleNames = ("background-color border border-top border-right border-bottom border-left border-color border-style border-width border-collapse border-spacing color display font-family font-size font-style font-weight height letter-spacing line-height margin margin-top margin-right margin-bottom margin-left max-height max-width min-width padding padding-top padding-right padding-bottom padding-left text-align text-decoration text-transform vertical-align white-space width").split(" ");
const safeValue = /^(?!.*(?:url\s*\(|expression\s*\(|javascript:|@import|\\|[<>]))[\s\S]+$/i;
const inlineImage = /^data:image\/(png|jpe?g|gif|webp);base64,([a-z0-9+/=]+)$/i;
const escape = s => s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export function sanitizeSignature(value = "") {
  if (typeof value !== "string" || value.length > MAX_SIGNATURE_LENGTH) throw new Error("Signature is too large. Use a smaller logo image.");
  return sanitizeHtml(value, {
    allowedTags: ["a","b","blockquote","br","center","div","em","font","h1","h2","h3","h4","h5","h6","hr","i","img","li","ol","p","span","strong","sub","sup","table","tbody","td","tfoot","th","thead","tr","u","ul"],
    allowedAttributes: {"*":["style","align","valign","dir","title"], a:["href"], img:["src","alt","width","height"], table:["width","border","cellpadding","cellspacing"], td:["width","height","colspan","rowspan"], th:["width","height","colspan","rowspan"],font:["face","size","color"]},
    allowedStyles: {"*":Object.fromEntries(allowedStyleNames.map(x=>[x,[safeValue]]))},
    allowedSchemes:["https","http","mailto"],
    allowedSchemesByTag:{img:["https","http","data"]},
    allowProtocolRelative:false,
    nonTextTags:["script","style","textarea","option","iframe","object","embed","svg","math"],
    transformTags: { img:(tag,attrs)=>{
      const src = attrs.src || "";
      if (src.startsWith("data:") && !inlineImage.test(src)) delete attrs.src;
      if (!/^https?:\/\//i.test(src) && !inlineImage.test(src)) delete attrs.src;
      return {tagName:tag,attribs:attrs};
    }},
    exclusiveFilter: frame => frame.tag === "img" && !frame.attribs.src
  }).trim();
}
export function plainSignature(value="") { return escape(String(value)).replace(/\r\n|\r|\n/g, "<br>"); }
export function signatureForMail(value, makeId) {
  const attachments = [];
  const html = sanitizeSignature(value).replace(/(<img\b[^>]*?\bsrc=")(data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=]+)(")/gi, (_m,start,url,end)=>{
    const match = url.match(inlineImage);
    const ext = match[1].toLowerCase().replace("jpeg","jpg");
    const cid = makeId() + "@pst-pulse.local";
    attachments.push({filename:"signature-logo-"+(attachments.length+1)+"."+ext,contentType:"image/"+(ext==="jpg"?"jpeg":ext),content:Buffer.from(match[2],"base64"),cid,contentDisposition:"inline"});
    return start+"cid:"+cid+end;
  });
  const text = sanitizeHtml(html.replace(/<br\s*\/?\s*>|<\/(?:p|div|tr|li|h[1-6])>/gi,"\n"),{allowedTags:[],allowedAttributes:{}})
    .replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;/g,"'").trim();
  return {html,text,attachments};
}
