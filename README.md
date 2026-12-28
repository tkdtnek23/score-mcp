# Score Bowling MCP (`score-mcp`)

All-in-one package for connecting **Score - Bowling Tracker** to AI agents (Pickle, Claude Desktop, Cursor, Codex, Muse, etc.) with a minimal **2-tool (`score_search` + `score_execute`)** architecture covering **66 commands** across 9 domains.

## Repository Structure

```text
score-mcp/
├── SKILL.md                  # Agent guide (auth flow, 2-tool pattern, safety rules)
├── commands.json             # 66 commands (27 read, 39 write) + 13 multi-step flows
├── server/
│   ├── index.js              # Firebase Cloud Functions v2 (kakaoCallback, verifyAuthCode)
│   └── package.json          # Node.js 22 dependencies
├── hosting/
│   ├── auth.html             # Redirect & 6-digit one-time code display page
│   └── firebase.example.json # Example Firebase Hosting + Functions config (nodejs22)
├── .gitignore
└── README.md
```

## Quick Start by Agent

### 1. Pickle (피클)
- Connect GitHub and point your Pickle to this repository (`SKILL.md` + `commands.json`).
- Send the Kakao OAuth link from `SKILL.md` in chat → enter the 6-digit code → your account is verified via `verifyAuthCode`.
- Note: Pickle's `연결 추가` currently supports official OAuth integrations only; use HTTP calls or shareable repo instructions.

### 2. Claude Desktop / Cursor / Codex (coming with HTTP MCP wrapper)
- Once the `scoreMcp` HTTP endpoint is deployed alongside `kakaoCallback` and `verifyAuthCode`, point your agent's MCP config at that single URL (or run a local `stdio` wrapper reading `commands.json`).

### 3. Muse / Web Agents
- Provide this public repository URL (`SKILL.md` + `commands.json`) or the deployed HTTPS endpoint URL.

## Live Endpoints (`score-28a45`, `us-central1`, `nodejs22`)

| Function | URL |
| --- | --- |
| `kakaoCallback` | `https://us-central1-score-28a45.cloudfunctions.net/kakaoCallback` |
| `verifyAuthCode` | `https://us-central1-score-28a45.cloudfunctions.net/verifyAuthCode` |
| Auth Web Page | `https://score-28a45.web.app/auth` |

## Security Checklist

- **NO secrets in git**: `KAKAO_CLIENT_SECRET` lives only in **Google Cloud Secret Manager** (`defineSecret("KAKAO_CLIENT_SECRET")`).
- **NO personal data in git**: `commands.json` contains zero real names, phone numbers, UIDs, or club IDs.
- **Single-use auth codes**: `pickleAuthCodes/{code}` expires in 10 minutes and is deleted immediately on verification.
- **New-user signup guard**: `ALLOW_NEW_USER_SIGNUP` defaults to `false`.
- **Server deployment**: Deploy with Node.js 22 (`firebase deploy --only functions:kakaoCallback,functions:verifyAuthCode`).
