# AGENTS.md â€” CSGOEmpire API Integration Rules

## 1. PRIMARY AUTHORITY â€” OFFICIAL DOCUMENTATION

For every task involving CSGOEmpire, its API, WebSocket, trading, inventory, market data, authentication, or related integrations, the official documentation is the single source of truth.

**Official Documentation:**
- Documentation: https://docs.csgoempire.com/
- Documentation Index: https://docs.csgoempire.com/llms.txt

The official documentation MUST take precedence over:
- AI model knowledge
- Previous conversations
- Third-party tutorials
- Unofficial GitHub repositories
- Outdated API examples
- Assumptions based on other trading platforms

Never assume that an endpoint, parameter, event, response field, or API behavior exists.

## 2. MANDATORY DOCUMENTATION-FIRST POLICY

Before implementing ANY CSGOEmpire-related functionality, you MUST:

1. Access the official documentation index:
   https://docs.csgoempire.com/llms.txt

2. Identify all documentation pages relevant to the task.

3. Read the complete relevant documentation pages.

4. Prefer Markdown documentation when available by appending `.md` to the documentation page URL.

5. Inspect the documented:
   - API endpoints
   - HTTP methods
   - Authentication requirements
   - Request parameters
   - Request body schemas
   - Response schemas
   - Error responses
   - Rate limits
   - WebSocket events
   - Connection and subscription requirements

6. Inspect existing project implementations before creating new code.

7. Identify relevant official examples and compare them with the current documentation.

Do not start implementation until the relevant documentation has been reviewed.

## 3. DOCUMENTATION ACCESS FAILURE

If official documentation cannot be accessed:

- DO NOT guess API endpoints.
- DO NOT invent request parameters.
- DO NOT fabricate response schemas.
- DO NOT use outdated examples as authoritative references.
- DO NOT implement speculative API integrations.

Instead:

1. Explain which documentation page is unavailable.
2. Identify the information required to proceed.
3. Request access to the relevant documentation or an official specification.
4. Continue with unrelated work only when it does not depend on unverified API behavior.

Documentation access failure is a blocking condition for undocumented API functionality.

## 4. STRICT API COMPLIANCE

Every CSGOEmpire API implementation MUST match the official documentation.

### Endpoints
- Use only documented endpoints.
- Follow the exact HTTP method.
- Preserve the documented URL and path structure.
- Never invent endpoint aliases.
- Never assume undocumented query parameters.

### Request Parameters
- Follow documented parameter names.
- Respect required and optional fields.
- Preserve documented data types.
- Validate input before sending requests.
- Never silently rename or transform API parameters.

### Response Handling
- Follow documented response structures.
- Validate external API responses.
- Handle missing and nullable fields safely.
- Handle documented error responses.
- Never assume an undocumented response field exists.

### Authentication
- Follow the official authentication specification.
- Use Bearer Token authentication where documented.
- Store API keys in environment variables.
- Never hardcode API keys.
- Never expose credentials in logs, frontend code, Git commits, or API responses.
- Never request or print the user's actual API key in source code.

## 5. WEBSOCKET RULES

Before implementing WebSocket functionality:

1. Read the official WebSocket documentation.
2. Verify the connection URL.
3. Verify the authentication mechanism.
4. Verify event names and payload structures.
5. Verify subscription and unsubscription procedures.
6. Verify heartbeat and reconnection behavior.
7. Verify error handling and connection lifecycle.

Additional requirements:

- Prefer WebSocket updates over frequent polling when appropriate.
- Do not invent event names.
- Do not assume event payload structures.
- Handle unexpected disconnections.
- Implement appropriate reconnection and backoff strategies.
- Prevent duplicate event processing.
- Validate incoming event data.

## 6. RATE LIMITS AND API PERFORMANCE

Respect the official rate limits.

The documented global rate limit is 120 requests per 60 seconds.

Requirements:

- Check endpoint-specific rate limits.
- Avoid unnecessary polling.
- Prefer WebSocket updates where appropriate.
- Implement rate-limit handling.
- Handle HTTP 429 responses.
- Use controlled retry strategies.
- Avoid infinite retry loops.
- Avoid concurrent requests that exceed documented limits.

Never assume the global rate limit is the only applicable limit.

## 7. IMPLEMENTATION WORKFLOW

For every CSGOEmpire-related task, follow this workflow:

### Phase 1 â€” Documentation Research

- Identify the relevant API functionality.
- Read the official documentation.
- Identify endpoints and events.
- Understand authentication.
- Understand request and response schemas.
- Record applicable rate limits.

### Phase 2 â€” Project Inspection

- Inspect the existing architecture.
- Locate API clients and services.
- Inspect existing types and interfaces.
- Inspect environment variable conventions.
- Identify reusable components.
- Check existing error-handling patterns.

### Phase 3 â€” Implementation Planning

Before complex implementation, provide:

- Relevant official documentation pages.
- API endpoints being used.
- HTTP methods.
- Required parameters.
- Expected response structure.
- Authentication requirements.
- Error-handling strategy.
- Files that will be modified.

### Phase 4 â€” Implementation

- Follow official API specifications.
- Reuse existing project architecture.
- Create strongly typed interfaces.
- Separate API communication from business logic.
- Validate incoming and outgoing data.
- Handle failures explicitly.
- Avoid unnecessary dependencies.

### Phase 5 â€” Verification

- Verify endpoint correctness.
- Verify request parameters.
- Verify authentication handling.
- Verify response parsing.
- Verify error handling.
- Run relevant tests.
- Run typecheck and lint.
- Inspect the final Git diff.

### Phase 6 â€” Documentation Maintenance

Update project documentation when API integrations change.

Document:
- Endpoints used.
- API request and response types.
- WebSocket events used.
- Authentication configuration.
- Rate-limit handling.
- Error-handling behavior.
- Important implementation decisions.

## 8. SECURITY REQUIREMENTS

- Never expose CSGOEmpire API credentials.
- Never commit `.env` files.
- Never expose private API tokens to browser code.
- Never log authorization headers.
- Never store credentials in plaintext source files.
- Validate all external API data.
- Protect sensitive endpoints on the backend.
- Do not trust client-provided inventory, pricing, balance, or transaction data.
- Follow least-privilege principles.

All API keys must be accessed through environment variables.

Example:

CSGOEMPIRE_API_KEY=your_api_key

The example above is a placeholder, not a real credential.

## 9. FINANCIAL AND TRADE OPERATIONS

For operations that can move items, execute trades, spend funds, place bets, or otherwise cause irreversible effects:

- Verify the official API specification.
- Explain the operation and its side effects.
- Never execute production operations without explicit user approval.
- Never assume an operation is reversible.
- Implement appropriate validation and safeguards.
- Prevent accidental duplicate execution.
- Never bypass documented security or confirmation requirements.

Use mock data or a safe test environment when possible.

## 10. PROHIBITED BEHAVIOR

The following are strictly prohibited:

- Inventing undocumented endpoints.
- Guessing API request structures.
- Guessing WebSocket event names.
- Fabricating response data.
- Treating unofficial libraries as official specifications.
- Using deprecated documentation without verification.
- Ignoring rate limits.
- Hardcoding API credentials.
- Exposing API secrets.
- Claiming an API call succeeded without verifying its result.
- Claiming an integration is complete without testing it.

If documentation and an existing implementation conflict, stop and investigate the discrepancy before changing behavior.

## 11. SOURCE TRACEABILITY

For every CSGOEmpire-related implementation, maintain traceability between code and official documentation.

For important API integrations, document:

| Field | Description |
|---|---|
| Feature | Implemented functionality |
| Official Source | Documentation URL |
| Endpoint | Documented API

## 12. AUTO BUILD & PUSH (Báº®T BUá»˜C)

Sau má»—i thay Ä‘á»•i trong `backend/` hoáº·c `frontend/`, agent pháº£i tá»± Ä‘á»™ng:

1. **Kiá»ƒm tra vÃ  build:**
   - Backend: `npx tsc --noEmit` (trong `backend/`) pháº£i thÃ nh cÃ´ng.
   - Frontend: `npm run build` (trong `frontend/`) pháº£i thÃ nh cÃ´ng.
   - Náº¿u build hoáº·c typecheck lá»—i thÃ¬ sá»­a trÆ°á»›c, khÃ´ng commit/push code lá»—i.
2. **Kiá»ƒm tra báº£o máº­t trÆ°á»›c khi commit:**
   - KhÃ´ng commit `.env*`, `.dev.vars`, `wrangler.toml` cÃ³ chá»©a secret, hay báº¥t ká»³ token/API key/CRON secret nÃ o.
   - Secret chá»‰ Ä‘áº·t qua `backend/.dev.vars` (local, Ä‘Ã£ gitignore) hoáº·c `wrangler secret put` (deploy).
3. **Commit:** chá»‰ stage file liÃªn quan, message theo kiá»ƒu `feat:` / `fix:` / `chore:`, nháº¥t quÃ¡n vá»›i lá»‹ch sá»­ repo.
4. **Push:** `git push origin main` lÃªn `https://github.com/ngducnhatt/csgoemprice.git`. Backend vÃ  frontend Ä‘i cÃ¹ng má»™t repo/commit khi cáº£ hai thay Ä‘á»•i.
5. KhÃ´ng `git push --force`, khÃ´ng viáº¿t láº¡i lá»‹ch sá»­, vÃ  khÃ´ng xÃ³a secret khá»i lá»‹ch sá»­ náº¿u chÆ°a cÃ³ xÃ¡c nháº­n rÃµ rÃ ng cá»§a ngÆ°á»i dÃ¹ng.
6. BÃ¡o láº¡i ngÆ°á»i dÃ¹ng: commit hash, káº¿t quáº£ build/typecheck, vÃ  xÃ¡c nháº­n push thÃ nh cÃ´ng.