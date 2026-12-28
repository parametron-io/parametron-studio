/** Single typed English text catalogue for new Studio UI surfaces. No i18n library. */
export const catalogue = {
  brand: {
    wordmark: "parametron",
  },
  theme: {
    label: "Theme",
    system: "System",
    dark: "Dark",
    light: "Light",
  },
  dialog: {
    close: "Close",
  },
  common: {
    cancel: "Cancel",
    confirm: "Confirm",
    retry: "Retry",
    dismiss: "Dismiss",
  },
  empty: {
    defaultTitle: "Nothing here yet",
    defaultDescription: "There is nothing to show right now.",
  },
  errors: {
    defaultTitle: "Something went wrong",
  },
} as const;

export type Catalogue = typeof catalogue;
export type ThemeLabelKey = keyof typeof catalogue.theme;
