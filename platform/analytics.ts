// Only a public project token may be embedded in the browser shell.
export function analyticsConfig(env: NodeJS.ProcessEnv) {
  const token = env.POSTHOG_PROJECT_TOKEN?.trim();
  const region = env.POSTHOG_REGION?.trim();
  if (!token || !/^phc_[a-zA-Z0-9_-]{16,128}$/.test(token)) return;
  if (region !== 'us' && region !== 'eu') return;
  const host = `https://${region}.i.posthog.com`;
  return { host, meta: `<meta name="matchline-analytics" content="${token}" data-host="${host}">` };
}
