/**
 * Score × Pickle 외부 로그인(6자리 1회용 코드) Cloud Functions 초안
 *
 * 배포 전 필요 환경변수 / 시크릿:
 * - KAKAO_CLIENT_SECRET (Firebase Functions Secret Manager)
 * - KAKAO_CLIENT_ID = "583c0ac28fe8d926efc280a82d1bfaba"
 * - AUTH_PAGE_URL = "https://score-28a45.web.app/auth"
 *
 * 비용 최적화:
 * - minInstances: 0 (대기 비용 0)
 * - RTDB 경로 pickleAuthCodes/{code} 만 사용 (TTL 10분, 검증 시 즉시 1회용 삭제)
 * - 기존 Score 실데이터(/users, /club 등)는 읽기 전용 조회만 수행
 *   (신규 가입자 생성은 ALLOW_NEW_USER_SIGNUP === "true" 일 때만 허용)
 */

const crypto = require("crypto");
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp();
}

const KAKAO_CLIENT_SECRET = defineSecret("KAKAO_CLIENT_SECRET");
const KAKAO_CLIENT_ID = "583c0ac28fe8d926efc280a82d1bfaba";
const KAKAO_REDIRECT_URI = "https://us-central1-score-28a45.cloudfunctions.net/kakaoCallback";
const AUTH_PAGE_URL = "https://score-28a45.web.app/auth";
const CODE_TTL_MS = 10 * 60 * 1000;

function isValidOneTimeCode(code) {
  return /^\d{6}$/.test(String(code || ""));
}

async function generateUniqueCode() {
  for (let i = 0; i < 8; i++) {
    const candidate = String(crypto.randomInt(100000, 1000000));
    const snap = await admin.database().ref(`pickleAuthCodes/${candidate}`).once("value");
    if (!snap.exists()) return candidate;
  }
  throw new Error("code_generation_failed");
}

/**
 * 1) 카카오 OAuth 콜백
 * - 인가 code → access_token → /v2/user/me
 * - Firebase Auth email "{kakaoId}@kakao.com" 으로 기존 유저 매칭
 * - 신규 가입자 허용 시 createUser (기본값 false: 안전 가드)
 * - 6자리 1회용 코드를 pickleAuthCodes/{code} 에 TTL 10분으로 저장
 * - auth.html?status=done&code=XXXXXX 로 리다이렉트
 */
exports.kakaoCallback = onRequest(
  { region: "us-central1", minInstances: 0, secrets: [KAKAO_CLIENT_SECRET] },
  async (req, res) => {
    const oauthCode = String(req.query.code || "");
    if (!oauthCode) {
      return res.redirect(`${AUTH_PAGE_URL}?status=error&error=missing_code`);
    }

    try {
      const tokenResp = await fetch("https://kauth.kakao.com/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: KAKAO_CLIENT_ID,
          redirect_uri: KAKAO_REDIRECT_URI,
          code: oauthCode,
          client_secret: KAKAO_CLIENT_SECRET.value(),
        }),
      });
      const tokenJson = await tokenResp.json();
      if (!tokenResp.ok || !tokenJson.access_token) {
        return res.redirect(`${AUTH_PAGE_URL}?status=error&error=kakao_token_failed`);
      }

      const meResp = await fetch("https://kapi.kakao.com/v2/user/me", {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      const meJson = await meResp.json();
      if (!meResp.ok || !meJson.id) {
        return res.redirect(`${AUTH_PAGE_URL}?status=error&error=kakao_me_failed`);
      }

      const kakaoId = String(meJson.id);
      const displayName = String(
        meJson.kakao_account?.profile?.nickname ||
          meJson.properties?.nickname ||
          "Score User"
      );
      const syntheticEmail = `${kakaoId}@kakao.com`;

      let userRecord = null;
      let isNewUser = false;
      try {
        userRecord = await admin.auth().getUserByEmail(syntheticEmail);
      } catch (err) {
        if (err.code === "auth/user-not-found") {
          const allowSignup = process.env.ALLOW_NEW_USER_SIGNUP === "true";
          if (!allowSignup) {
            return res.redirect(`${AUTH_PAGE_URL}?status=error&error=user_not_found`);
          }
          userRecord = await admin.auth().createUser({
            email: syntheticEmail,
            displayName,
            emailVerified: true,
          });
          isNewUser = true;
        } else {
          throw err;
        }
      }

      const linkCode = await generateUniqueCode();
      const now = Date.now();
      await admin.database().ref(`pickleAuthCodes/${linkCode}`).set({
        provider: "kakao",
        firebaseUid: userRecord.uid,
        displayName,
        isNewUser,
        createdAt: now,
        expiresAt: now + CODE_TTL_MS,
      });

      const doneUrl = new URL(AUTH_PAGE_URL);
      doneUrl.searchParams.set("status", "done");
      doneUrl.searchParams.set("provider", "kakao");
      doneUrl.searchParams.set("code", linkCode);
      doneUrl.searchParams.set("name", displayName);
      return res.redirect(doneUrl.toString());
    } catch (err) {
      console.error("kakaoCallback error", err);
      return res.redirect(`${AUTH_PAGE_URL}?status=error&error=internal_error`);
    }
  }
);

/**
 * 2) 미니앱 app.py 가 6자리 코드 검증 시 호출하는 엔드포인트
 * - 유효한 코드면 최소 유저 정보 반환 후 DB 에서 1회용 즉시 삭제
 */
exports.verifyAuthCode = onRequest(
  { region: "us-central1", minInstances: 0 },
  async (req, res) => {
    const code = String((req.body && req.body.code) || req.query.code || "").trim();
    if (!isValidOneTimeCode(code)) {
      return res.status(400).json({ ok: false, error: "invalid_code" });
    }

    try {
      const ref = admin.database().ref(`pickleAuthCodes/${code}`);
      const snap = await ref.once("value");
      const data = snap.val();

      if (!data) {
        return res.status(404).json({ ok: false, error: "code_not_found" });
      }
      if (Date.now() > Number(data.expiresAt || 0)) {
        await ref.remove();
        return res.status(410).json({ ok: false, error: "code_expired" });
      }

      await ref.remove();
      return res.json({
        ok: true,
        provider: data.provider,
        firebaseUid: data.firebaseUid,
        displayName: data.displayName,
        isNewUser: Boolean(data.isNewUser),
      });
    } catch (err) {
      console.error("verifyAuthCode error", err);
      return res.status(500).json({ ok: false, error: "internal_error" });
    }
  }
);
