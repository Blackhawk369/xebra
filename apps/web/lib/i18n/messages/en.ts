/** Default English message catalog. Every other locale falls back to these keys. */
export const en = {
  "layout.skipToContent": "Skip to content",
} as const;

export type MessageKey = keyof typeof en;
export type MessageCatalog = Partial<Record<MessageKey, string>>;
