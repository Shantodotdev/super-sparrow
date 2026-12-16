/** The destinations offered by the command palette. */
export const paletteLinks = [
  { to: "/issues", label: "My issues" },
  { to: "/personal", label: "Personal Issues" },
  { to: "/calendar", label: "Calendar" },
  { to: "/inbox", label: "Inbox" },
  { to: "/$projectSlug/issues", label: "Issues" },
  { to: "/$projectSlug/pulls", label: "Pull requests" },
  { to: "/$projectSlug/milestones", label: "Milestones" },
  { to: "/$projectSlug/alerts", label: "Alerts" },
  { to: "/$projectSlug/reports", label: "Reports" },
  { to: "/integrations", label: "Integrations" },
  { to: "/settings", label: "People and agents" },
  { to: "/settings/shortcuts", label: "Keyboard shortcuts" },
] as const;
