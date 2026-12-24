# Mz-editor

Backend API for AI-assisted Mozhi (`.mz`) code generation and editing.

## Runtime

Dependency-free Node.js serverless functions compatible with Vercel. All endpoints accept and return JSON:

- `POST /api/mz/generate`
- `POST /api/mz/convert`
- `POST /api/mz/explain`
- `POST /api/mz/fix`
- `POST /api/mz/complete`
- `POST /api/mz/validate`

## Environment configuration

Set these variables in the server deployment environment. Never expose them in browser code or commit them to Git.

| Variable | Required | Description |
| --- | --- | --- |
| `AI_BASE_URL` | Yes | OpenAI-compatible API base URL, e.g. `https://api.openai.com/v1` |
| `AI_API_KEY` | Yes | Provider API key |
| `AI_MODEL` | Yes | Model identifier supported by the provider |
| `MZ_API_ALLOWED_ORIGIN` | No | Exact editor origin allowed by CORS |

The API appends `/chat/completions` to `AI_BASE_URL`. The provider must implement the OpenAI Chat Completions format. Credentials stay on the server.

## Generate example

```http
POST /api/mz/generate
Content-Type: application/json
```

Request:

```json
{
  "prompt": "Create a hello world program",
  "output_format": "mz"
}
```

Success response:

```json
{
  "success": true,
  "action": "generate",
  "language": "mozhi",
  "result": "print(\"Hello, World!\")",
  "format": "mz",
  "filename": "main.mz",
  "code": "print(\"Hello, World!\")"
}
```

## Other request bodies

- Convert: `{ "prompt": "Convert this", "source_language": "Python", "code": "print('hi')" }`
- Explain: `{ "code": "..." }`
- Fix: `{ "code": "...", "prompt": "Describe the error if it cannot be fixed" }`
- Complete: `{ "code": "...", "prompt": "Continue the function" }`
- Validate: `{ "code": "..." }`

The validate endpoint currently returns HTTP 501 with `compiler_not_configured`. It deliberately does not pretend AI output is compiler-validated. Connect a real Mozhi compiler service before enabling validation.

## Errors

Error responses use `{ "success": false, "error": "...", "message": "..." }`. Status codes include 400 (invalid input), 404 (unknown action), 405 (wrong method), 413 (input too large), 502 (provider failure), 503 (missing provider configuration), and 501 (compiler integration missing).

## Development

Requires Node.js 20 or newer.

```sh
npm test
```

## Production notes

- Configure usage limits and abuse protection at the hosting platform or API gateway before public exposure. In-memory rate limiting is intentionally not used in serverless instances.
- Set `MZ_API_ALLOWED_ORIGIN` to the exact editor origin when browser access is required.
- Add authentication at the hosting/API gateway layer if the editor is private.
- AI-generated code is untrusted and not compiler-verified. Run it only in a sandbox after validation.
