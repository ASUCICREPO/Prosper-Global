# ACoRN Frontend Implementation Plan

## Key Design Decisions

1. **Next.js version**: Downgrade from 16.0.1 to 15.3.3. Amplify Hosting supports 12–15 only. The eslint-config-next dev dep must also be pinned to 15.3.3 to avoid peer-dep mismatches.

2. **Tailwind CSS 4**: Keep the existing Tailwind v4 setup (`@import "tailwindcss"` in globals.css, `@tailwindcss/postcss` plugin). Tailwind v4 uses CSS-based configuration with `@theme` blocks rather than a tailwind.config.ts file. Theme colors will be defined via CSS custom properties in globals.css.

3. **Amplify v6 for App Router**: Use the Gen1 client-side pattern: create a `ConfigureAmplifyClientSide` component that calls `Amplify.configure(config, { ssr: true })` and import it into the root layout. No `@aws-amplify/adapter-nextjs` needed since all auth happens client-side via the Authenticator UI component. The `@aws-amplify/ui-react` Authenticator wraps the app for login/signup flow.

4. **API client pattern**: Plain `fetch()` with `AbortController` (30s timeout), Cognito JWT in `Authorization` header obtained from `fetchAuthSession()`. No axios or other HTTP libs — keeps the bundle lean and avoids extra deps. Error mapping follows the steering rules (timeout → user-friendly message, 5xx → server error, 4xx → request error).

5. **Auth context**: React Context wrapping `@aws-amplify/ui-react` Authenticator. The `useAuth` hook exposes `user`, `isAuthenticated`, `signOut`. Auth tokens for API calls come from `fetchAuthSession()` directly in the API client, not from context (avoids stale tokens).

6. **State management**: React Context + custom hooks per feature (useUpload, usePipelineStatus, useReports). No Redux or Zustand — the app's state needs are simple enough for Context API.

7. **Polling**: `usePipelineStatus` hook uses `setInterval` at 10s for in-progress assessments, with cleanup on unmount and pause when all assessments are complete/failed.

---

## Implementation Plan

- [ ] 1. **Downgrade Next.js and install dependencies**
      Rewrite `package.json`: next 15.3.3, react 19.2.0, react-dom 19.2.0, aws-amplify 6.x, @aws-amplify/ui-react 6.x, react-icons 5.x. Dev deps: typescript ^5, @types/node ^20, @types/react ^19, @types/react-dom ^19, @tailwindcss/postcss ^4, tailwindcss ^4, eslint ^9, eslint-config-next 15.3.3. Delete package-lock.json and node_modules, then run `npm install`. Fix any peer-dep warnings.
      Files: `frontend/package.json`
      Verify: `npm ls next` shows 15.3.3; `npm ls aws-amplify` shows 6.x; no `npm ERR!` in install output.

- [ ] 2. **Create directory structure**
      Create: `components/auth/`, `components/upload/`, `components/pipeline/`, `components/reports/`, `components/layout/`, `hooks/`, `contexts/`, `lib/`, `types/`.
      Files: directories only (no files yet)
      Verify: All directories exist under `frontend/`.

- [ ] 3. **Create lib/config.ts — app configuration**
      Config object reading NEXT_PUBLIC_API_URL, NEXT_PUBLIC_AWS_REGION, NEXT_PUBLIC_USER_POOL_ID, NEXT_PUBLIC_USER_POOL_CLIENT_ID, NEXT_PUBLIC_IDENTITY_POOL_ID. Throw in production if NEXT_PUBLIC_API_URL missing. Provide fallback values for local dev (empty strings with console warnings).
      Files: `frontend/lib/config.ts`
      Verify: TypeScript compiles without errors (`npx tsc --noEmit` in frontend dir).

- [ ] 4. **Create types/index.ts — TypeScript types**
      Define: Assessment (id, status, language, location, interviewer, createdAt, stages array), PipelineStage (name, status union 'pending'|'in-progress'|'complete'|'failed', startedAt?, completedAt?), Report (id, assessmentId, location, generatedAt, htmlUrl, summary), UploadMetadata (language, interviewer, location, date, notes), ApiError (message, statusCode?), SupportedLanguage type with the 5 language codes.
      Files: `frontend/types/index.ts`
      Verify: `npx tsc --noEmit` passes.

- [ ] 5. **Update app/globals.css — ACoRN theme**
      Replace default globals.css with Tailwind v4 `@import "tailwindcss"` plus `@theme inline` block defining ACoRN colors: primary blue #2563eb, success green #16a34a, warning amber #d97706, error red #dc2626, neutral grays. Keep Geist font variables. Set body styles. Add dark mode support.
      Files: `frontend/app/globals.css`
      Verify: File is valid CSS; `npx tsc --noEmit` still passes.

- [ ] 6. **Create .env.local.example**
      Document all NEXT_PUBLIC_ env vars with placeholder values and comments explaining each.
      Files: `frontend/.env.local.example`
      Verify: File exists with all 5 env vars.

- [ ] 7. **Create Amplify auth layer**
      (a) `lib/amplify-config.ts` — Amplify.configure() call with Cognito config from env vars, `ssr: true`.
      (b) `contexts/auth-context.tsx` — AuthContext with user, isAuthenticated, signOut. Uses Amplify `getCurrentUser` and `fetchAuthSession`.
      (c) `components/auth/auth-provider.tsx` — 'use client'; wraps children with Amplify Authenticator from @aws-amplify/ui-react, plus AuthContext.Provider.
      (d) `components/auth/login-page.tsx` — Styled login/signup using the Authenticator component with ACoRN branding.
      Files: `frontend/lib/amplify-config.ts`, `frontend/contexts/auth-context.tsx`, `frontend/components/auth/auth-provider.tsx`, `frontend/components/auth/login-page.tsx`
      Verify: `npx tsc --noEmit` passes.

- [ ] 8. **Create lib/api.ts — API client**
      Functions: uploadAudio(file, metadata) POST /upload multipart; getStatus(assessmentId) GET /status/{id}; getReports() GET /reports; getReport(reportId) GET /reports/{id}; startPipeline(assessmentId) POST /pipeline/start. Each uses AbortController 30s timeout, auth token from fetchAuthSession(), user-friendly error messages (timeout/network/4xx/5xx mapping). Base URL from config.
      Files: `frontend/lib/api.ts`
      Verify: `npx tsc --noEmit` passes.

- [ ] 9. **Create layout components**
      (a) `components/layout/navbar.tsx` — App title "ACoRN", user info from auth context, sign-out button, responsive. data-testid attrs.
      (b) `components/layout/sidebar.tsx` — Nav links: Dashboard (/), Upload (/upload), Pipeline (/pipeline), Reports (/reports). Active state highlighting. Mobile drawer (hamburger toggle). data-testid attrs.
      (c) `components/layout/main-layout.tsx` — Combines navbar + sidebar + main content area. Responsive: mobile drawer, desktop fixed sidebar.
      Files: `frontend/components/layout/navbar.tsx`, `frontend/components/layout/sidebar.tsx`, `frontend/components/layout/main-layout.tsx`
      Verify: `npx tsc --noEmit` passes.

- [ ] 10. **Create upload feature**
       (a) `hooks/use-upload.ts` — Manages upload state (idle/uploading/success/error), calls api.uploadAudio, tracks progress.
       (b) `components/upload/upload-form.tsx` — Audio file picker (accept audio/*), language dropdown (5 languages), metadata fields (interviewer, location, date, notes), upload button with loading spinner, progress indicator, success/error toast, form validation, data-testid on all interactive elements, min 44x44px touch targets.
       Files: `frontend/hooks/use-upload.ts`, `frontend/components/upload/upload-form.tsx`
       Verify: `npx tsc --noEmit` passes.

- [ ] 11. **Create pipeline status feature**
       (a) `hooks/use-pipeline-status.ts` — Polls getStatus every 10s for in-progress assessments, pauses when complete/failed, cleanup on unmount.
       (b) `components/pipeline/stage-badge.tsx` — Individual stage indicator: pending (gray), in-progress (blue + spinner), complete (green check), failed (red X). data-testid.
       (c) `components/pipeline/pipeline-tracker.tsx` — Shows assessments as cards; stages: Upload → Transcribe → Translate → Redact → Extract → Aggregate → Report; expandable detail with timestamps and duration; auto-refresh badge; data-testid attrs.
       Files: `frontend/hooks/use-pipeline-status.ts`, `frontend/components/pipeline/stage-badge.tsx`, `frontend/components/pipeline/pipeline-tracker.tsx`
       Verify: `npx tsc --noEmit` passes.

- [ ] 12. **Create reports feature**
       (a) `hooks/use-reports.ts` — Fetches report list and individual reports via API.
       (b) `components/reports/report-list.tsx` — Table/grid of reports; columns: location, date, language, status. Click to navigate to detail. data-testid attrs.
       (c) `components/reports/report-viewer.tsx` — Renders HTML report in sandboxed iframe. Download PDF placeholder button. Back navigation. data-testid attrs.
       Files: `frontend/hooks/use-reports.ts`, `frontend/components/reports/report-list.tsx`, `frontend/components/reports/report-viewer.tsx`
       Verify: `npx tsc --noEmit` passes.

- [ ] 13. **Create/update all pages**
       (a) Update `app/layout.tsx` — Import globals.css, ConfigureAmplifyClientSide, wrap with AuthProvider + MainLayout. Set metadata title "ACoRN Dashboard", description. Keep Geist fonts.
       (b) Update `app/page.tsx` — Dashboard: summary stats (total, in-progress, completed, failed assessments), recent uploads list, quick-upload button linking to /upload.
       (c) Create `app/upload/page.tsx` — Renders UploadForm.
       (d) Create `app/pipeline/page.tsx` — Renders PipelineTracker.
       (e) Create `app/reports/page.tsx` — Renders ReportList.
       (f) Create `app/reports/[reportId]/page.tsx` — Renders ReportViewer with reportId from params.
       All pages: 'use client' where needed, responsive Tailwind, semantic HTML.
       Files: `frontend/app/layout.tsx`, `frontend/app/page.tsx`, `frontend/app/upload/page.tsx`, `frontend/app/pipeline/page.tsx`, `frontend/app/reports/page.tsx`, `frontend/app/reports/[reportId]/page.tsx`
       Verify: `npx tsc --noEmit` passes.

- [ ] 14. **Build verification**
       Run `npm run build` in the frontend directory. Must pass. If TS or build errors occur, fix them and re-run until clean.
       Files: none (verification only)
       Verify: `npm run build` exits 0; `.next/` build output generated.

---

## Risks & Mitigations

| Risk | Mitigation |
|------|-----------|
| Next.js 16→15 downgrade may break eslint config format | eslint-config-next 15.3.3 uses flat config; the existing eslint.config.mjs uses the `defineConfig` API from eslint 9 which is compatible |
| Tailwind v4 `@theme` syntax less documented | Already working in the scaffold; ACoRN theme just extends existing pattern |
| aws-amplify v6 peer deps with React 19 | Amplify v6 supports React 18+; v6.14+ has React 19 support. Use `--legacy-peer-deps` if needed |
| @aws-amplify/ui-react Authenticator may not style well with Tailwind | Import Amplify UI's CSS for the Authenticator component specifically, apply custom overrides |
| Next.js 15 App Router: server vs client boundary | All hooks/context components need 'use client'; pages that use hooks need 'use client'; layout stays server component except ConfigureAmplify |
