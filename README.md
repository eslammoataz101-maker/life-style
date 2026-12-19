# LIFE STYLE GYM

Gym management web application built with React, Vite, TypeScript, Tailwind CSS, and Firebase (Authentication + Cloud Firestore on the Spark plan).

## Development

```bash
npm install
npm run dev
```

Type-check and build:

```bash
npm run lint
npm run build
```

## Optional: Enabling Firebase App Check Later

Firebase App Check is **optional**. When `VITE_FIREBASE_APPCHECK_SITE_KEY` is not set:

- App Check is skipped silently with no errors or prompts.
- The application and the public "Join the Community" form continue working normally.
- Public join requests remain protected by the hidden honeypot field, the minimum fill-time check (`>= 3s`), deterministic hashed phone document IDs, and strict Firestore security rules validation.

To enable App Check (reCAPTCHA v3) later:

1. In **Google reCAPTCHA Admin**, create a **reCAPTCHA v3** site key for your app's domain(s).
2. In **Firebase Console → App Check → Apps**, register your web app with the **reCAPTCHA v3** provider and paste the secret key.
3. Add the **public site key** as a build/environment variable:

   ```env
   VITE_FIREBASE_APPCHECK_SITE_KEY="your-recaptcha-v3-site-key"
   ```

4. Rebuild/redeploy the app. `src/lib/firebase.ts` detects the key automatically and initializes `ReCaptchaV3Provider` with auto-refresh enabled.
5. Monitor legitimate traffic under **Firebase Console → App Check → Metrics** before enabling enforcement on Cloud Firestore.
