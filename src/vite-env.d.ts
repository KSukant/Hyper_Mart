/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_RENDER_EPOCH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
