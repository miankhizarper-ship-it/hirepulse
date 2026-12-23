/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Clerk publishable key (public, safe to expose). */
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string;
  /** Base URL of the HirePulse API Worker. */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
