# Isolated Mozhi Sandbox Setup

The public API never executes submitted source inside the API service. Each run is sent to a disposable E2B VM using the pinned Mozhi v3.18.1 runtime.

## One-time setup

1. Create an E2B project and an API key at https://console.e2b.dev/?tab=keys.
2. In GitHub, open this repository's **Settings → Secrets and variables → Actions** and add a repository secret named `E2B_API_KEY`. Never commit or paste the key into source files.
3. Open **Actions → Build Mozhi E2B Sandbox Template → Run workflow**. Wait for the workflow to finish successfully. It builds the `mozhi-v3-18-1` template and verifies the official Mozhi release SHA-256 digest and version.
4. In Render, open the `mz-editor-api` service → **Environment** and add `E2B_API_KEY` with the same E2B key. Save changes.
5. Merge the reviewed PR into the branch configured for the Render service. Render will deploy the API changes automatically.

## Runtime controls

- Each request gets a fresh E2B sandbox; the sandbox is destroyed after the run.
- Public network access is disabled for the sandbox.
- Mozhi source limit: 64 KiB.
- Runtime limit: 15 seconds.
- Output limit: 256 KiB.
- Sandbox resources: 1 vCPU and 512 MiB RAM.
- Maximum concurrent runs per API instance: 3.
- If the key or template is unavailable, the API fails closed and does not run code locally.

E2B usage may incur charges after any applicable trial credits. Review the current E2B plan and usage limits before enabling the public endpoint.
