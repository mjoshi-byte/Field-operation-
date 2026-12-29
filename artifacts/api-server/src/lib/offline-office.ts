import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
// The build places the sandbox beside the bundled API entry point.
const sandbox = fileURLToPath(new URL("./offline-office", import.meta.url));

export async function convertOffline(dir: string, src: string, launcher = sandbox) {
  const profile = path.join(dir, "profile");
  const user = path.join(profile, "user");
  await mkdir(user, { recursive: true });
  await writeFile(path.join(user, "registrymodifications.xcu"), `
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
  </item>
</oor:items>`);

  // Never fall back to unrestricted soffice if the sandbox fails.
  // GNU timeout kills the entire process group, including LibreOffice helpers.
  await run("timeout", ["--signal=KILL", "900s", launcher,
    `-env:UserInstallation=${pathToFileURL(profile).href}`,
    "--headless", "--norestore", "--convert-to", "pdf", "--outdir", dir, src,
  ], {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, LANG: "C.UTF-8" },
    maxBuffer: 10 * 1024 * 1024,
  });
}
