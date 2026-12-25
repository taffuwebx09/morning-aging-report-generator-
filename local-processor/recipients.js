// Shared by the browser and local API. Never infer missing characters in an address.
const LOCAL = /^[A-Za-z0-9!#$%&'*+\/=?^_`{|}~.-]+$/;
const DOMAIN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
export function isEmail(value) {
  if (typeof value !== "string" || value.length > 254) return false;
  const parts = value.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  return local.length <= 64 && LOCAL.test(local) && !local.startsWith(".") && !local.endsWith(".") && !local.includes("..") && DOMAIN.test(domain);
}
export function parseRecipients(input) {
  const entries = Array.isArray(input) ? input : [input ?? ""];
  const results = [];
  for (const entry of entries) {
    if (typeof entry !== "string") { results.push({value:String(entry),valid:false}); continue; }
    // Separators within a quoted Gmail display name are not address separators.
    const pieces = []; let quote = false, angleDepth = 0, piece = "";
    for (const char of entry) {
      if (char === '"') quote = !quote;
      if (!quote && char === "<") angleDepth++;
      if (!quote && char === ">") angleDepth--;
      if (!quote && angleDepth === 0 && /[,;\r\n\t]/.test(char)) {
        pieces.push(piece); piece = "";
      } else piece += char;
    }
    pieces.push(piece);
    for (const raw of pieces) {
      const value = raw.trim();
      if (!value) continue;
      const angle = value.match(/^([^<>]*)<([^<>]+)>$/);
      if (angle && !angle[1].includes("@")) {
        const addr = angle[2].trim();
        results.push({value:isEmail(addr)?addr:value,valid:isEmail(addr)});
      } else if (/[<>"\\]/.test(value)) {
        results.push({value,valid:false});
      } else for (const v of value.split(/\s+/).filter(Boolean)) results.push({value:v,valid:isEmail(v)});
    }
  }
  const seen = new Set();
  return results.filter(item => {
    if (!item.valid) return true;
    const key = item.value.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}
export function validateRecipients(toInput, ccInput) {
  const toItems = parseRecipients(toInput), ccItems = parseRecipients(ccInput);
  const to = toItems.filter(x=>x.valid).map(x=>x.value);
  const toSet = new Set(to.map(x=>x.toLowerCase()));
  const cc = ccItems.filter(x=>x.valid && !toSet.has(x.value.toLowerCase())).map(x=>x.value);
  const duplicates = ccItems.filter(x=>x.valid && toSet.has(x.value.toLowerCase())).map(x=>x.value);
  const invalid = [...toItems.filter(x=>!x.valid).map(x=>({field:"To",value:x.value})), ...ccItems.filter(x=>!x.valid).map(x=>({field:"CC",value:x.value}))];
  const error = invalid.length ? "Invalid email " + invalid.map(x=>x.field+": "+x.value).join("; ") + ". Correct every highlighted address."
    : !to.length ? "To mein kam se kam ek valid email required hai." : "";
  return {to,cc,duplicates,invalid,error,ok:!error};
}
