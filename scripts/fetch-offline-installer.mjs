// The tested release is pinned by URL and SHA-256 so website builds never serve an
// unverified installer or depend on the user's network reaching npm/GitHub.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const release = "https://github.com/taffuwebx09/morning-aging-report-generator-/releases/download/pst-pulse-offline-2.7.0.1/PST-Pulse-Setup-Offline.exe";
const expected = "45f6062cf183028a4a4c8d46eb47c94def929cc34e589183af7d465c747cfc10";
const file = fileURLToPath(new URL("../public/downloads/PST-Pulse-Setup-Offline.exe", import.meta.url));
const part = file + ".part";
async function checksum(path) {
  try {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest("hex");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
await mkdir(dirname(file), { recursive: true });
if (await checksum(file) !== expected) {
  let failure;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(release, { signal: AbortSignal.timeout(180000) });
      if (!response.ok || !response.body) throw new Error("Release download HTTP " + response.status);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(part));
      if (await checksum(part) !== expected) throw new Error("Offline installer checksum mismatch");
      await rm(file, { force: true });
      await rename(part, file);
      failure = null;
      break;
    } catch (error) {
      failure = error;
      await rm(part, { force: true });
      if (attempt < 3) await new Promise(r => setTimeout(r, 1000 * attempt));
    }
  }
  if (failure) throw failure;
}
await writeFile(file + ".sha256", expected + "  PST-Pulse-Setup-Offline.exe\n");
console.log("Verified offline Windows installer SHA-256:", expected);
