# Score Bowling MCP — Agent Skill Guide

This guide tells any AI agent (Pickle, Claude, Cursor, Codex, Muse, etc.) how to authenticate a user and interact with the **Score Bowling** backend safely using a 2-tool design: `score_search` and `score_execute`.

## Core Principles

1. **Zero secrets in client/repo**: Never ask users for `KAKAO_CLIENT_SECRET`, Firebase Admin keys, or passwords in chat.
2. **Read before write**: Use `score_search` on `commands.json` first to look up the exact command ID, required parameters, permissions, and risk level.
3. **Confirm destructive actions**: Always ask the user for explicit confirmation before executing any `write` command that deletes data, leaves/removes clubs, transfers ownership, or modifies other members' records.
4. **Preserve real data**: Never invent sample scores, club names, or IDs. Show only verified results from the user's account.
5. **Respect `locale` & `timezone`**: Score serves users globally (Korean, English, etc.). Match the user's language and timezone.
6. **Follow multi-step `flow`s**: 13 complex `write` commands (e.g. `club.create`) define an ordered `flow` array in `commands.json`. Ask only the missing required inputs step-by-step.
7. **Present rich UI when supported**: Format game stats, rankings, and club lists as clean cards/tables with real club cover images when available.

## Authentication (Kakao OAuth → 6-Digit One-Time Code)

The backend exposes two live Firebase Cloud Functions v2 endpoints (`us-central1`, `nodejs22`):

- `GET https://us-central1-score-28a45.cloudfunctions.net/kakaoCallback`
- `POST https://us-central1-score-28a45.cloudfunctions.net/verifyAuthCode`

### Flow

1. Give the user the direct Kakao OAuth link:
   ```text
   https://kauth.kakao.com/oauth/authorize?client_id=583c0ac28fe8d926efc280a82d1bfaba&redirect_uri=https%3A%2F%2Fus-central1-score-28a45.cloudfunctions.net%2FkakaoCallback&response_type=code&state=pickle_code
   ```
2. After signing in with Kakao, the browser redirects to `https://score-28a45.web.app/auth?status=ok&code=XXXXXX` and shows a **6-digit one-time code** (TTL 10 minutes).
3. Ask the user for the 6-digit code and call:
   ```bash
   curl -sS -X POST https://us-central1-score-28a45.cloudfunctions.net/verifyAuthCode \
     -H 'Content-Type: application/json' \
     -d '{"code":"XXXXXX"}'
   ```
4. Response on success (`HTTP 200`):
   ```json
   {
     "ok": true,
     "provider": "kakao",
     "firebaseUid": "<uid>",
     "displayName": "<name>",
     "isNewUser": false
   }
   ```
   The 6-digit code is immediately deleted from RTDB after verification (single-use).
5. **New user signup guard**: `ALLOW_NEW_USER_SIGNUP` defaults to `false`. Existing Score accounts match by email `{kakaoId}@kakao.com`.

## 2-Tool Command Workflow

### 1) `score_search` (local / static — 0 backend calls)
Search `commands.json` (66 commands across 9 domains: 27 `read`, 39 `write`) using Korean or English keywords to retrieve:
- `id` (e.g. `club.create`, `record.list`)
- `method` / `risk` / `requiresAuth`
- `inputSchema` (JSON Schema)
- `flow` (for 13 multi-step write commands)

### 2) `score_execute` (live backend — once deployed)
Execute a single validated command by `id` + `params` on behalf of the authenticated user.
- Enforce role permissions (`owner` / `admin` / `member`).
- Prefer indexed reads (`userStats`, `userClubs`, `recordIndex`) over full-tree scans.
- Keep Cloud Functions at `minInstances: 0` to minimize idle cost.
