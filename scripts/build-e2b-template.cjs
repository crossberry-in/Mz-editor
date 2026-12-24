"use strict";

const VERSION = "3.18.1";
const ASSET = "mozhi-interpreter-linux-x86_64";
const ALIAS = "mozhi-v3-18-1";

async function main() {
  const { Template, defaultBuildLogger } = await import("e2b");
  const template = Template()
    .fromBaseImage()
    .aptInstall(["curl", "ca-certificates", "jq", "python3"])
    .copy("./sandbox/runner.py", "/tmp/mz-sandbox-runner.py")
    .runCmd(`set -eu
curl -fsSL --retry 3 "https://api.github.com/repos/crossberry-in/mozhi-doc/releases/tags/v${VERSION}" -o /tmp/mozhi-release.json
url="$(jq -er '.assets[] | select(.name == "${ASSET}") | .browser_download_url' /tmp/mozhi-release.json)"
digest="$(jq -er '.assets[] | select(.name == "${ASSET}") | .digest // empty' /tmp/mozhi-release.json)"
case "$digest" in sha256:*) ;; *) echo "Pinned Mozhi release has no SHA-256 digest; refusing template build." >&2; exit 1 ;; esac
curl -fsSL --retry 3 "$url" -o /usr/local/bin/mozhi-interpreter
printf '%s  %s\\n' "${digest#sha256:}" "/usr/local/bin/mozhi-interpreter" | sha256sum -c -
install -m 0555 /tmp/mz-sandbox-runner.py /usr/local/bin/mz-sandbox-runner.py
chmod 0555 /usr/local/bin/mozhi-interpreter
/usr/local/bin/mozhi-interpreter --version | grep -F "${VERSION}"
rm -f /tmp/mozhi-release.json /tmp/mz-sandbox-runner.py`, { user: "root" });

  await Template.build(template, {
    alias: ALIAS,
    cpuCount: 1,
    memoryMB: 1024,
    onBuildLogs: defaultBuildLogger()
  });
  process.stdout.write("Built E2B template " + ALIAS + " for Mozhi v" + VERSION + ".\n");
}

main().catch(error => {
  process.stderr.write("E2B template build failed: " + error.message + "\n");
  process.exitCode = 1;
});
