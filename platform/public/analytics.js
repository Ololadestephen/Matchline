// No SDK, DOM capture or session replay. Callers can only supply an event name.
const events = new Set([
  '$pageview', '$pageleave', 'demo_opened', 'replay_started', 'replay_completed',
  'workspace_created', 'invoice_drafted', 'invoice_issued', 'payment_update_seen',
]);
const preference = 'matchline.analytics';
const visitorKey = 'matchline.visitor';
const visitKey = 'matchline.visit';
const disabled = () => {};
const sources = new Map([
  ['x', 'x'], ['twitter', 'x'], ['x.com', 'x'], ['t.co', 'x'], ['twitter.com', 'x'],
  ['github', 'github'], ['github.com', 'github'], ['dorahacks', 'dorahacks'], ['dorahacks.io', 'dorahacks'],
  ['youtube', 'youtube'], ['youtube.com', 'youtube'], ['youtu.be', 'youtube'], ['google.com', 'google'],
]);

const channels = new Set([...sources.values(), 'direct', 'other']);

function source() {
  const tag = new URLSearchParams(location.search).get('utm_source');
  if (tag) return sources.get(tag.toLowerCase()) || 'other';
  if (!document.referrer) return 'direct';
  const domain = new URL(document.referrer).hostname.replace(/^www\./, '');
  return sources.get(domain) || 'other';
}

function visit(visitor) {
  const now = Date.now();
  const [id, time, channel, owner] = (sessionStorage.getItem(visitKey) || '').split('|');
  // Reuse a tab's acquisition channel across the home, demo and workspace.
  const resume = owner === visitor && now - Number(time) < 1800000 && /^[a-f0-9-]{36}$/.test(id);
  const session = resume ? id : crypto.randomUUID();
  const campaign = resume && channels.has(channel)
    ? channel : source();
  sessionStorage.setItem(visitKey, [session, now, campaign, visitor].join('|'));
  return { $session_id: session, channel: campaign };
}

function permitted() {
  return !navigator.globalPrivacyControl && navigator.doNotTrack !== '1';
}

function send(config, event, page) {
  if (!events.has(event) || !permitted() || localStorage.getItem(preference) !== 'yes') return;
  let visitor = localStorage.getItem(visitorKey);
  if (!/^[a-f0-9-]{36}$/.test(visitor)) {
    visitor = crypto.randomUUID();
    localStorage.setItem(visitorKey, visitor);
  }
  const properties = {
    ...visit(visitor), $process_person_profile: false, page,
    $current_url: location.origin + (page === 'demo' ? '/demo' : '/'),
    $device_type: matchMedia('(max-width: 767px)').matches ? 'Mobile' : 'Desktop',
  };
  const body = JSON.stringify({ api_key: config.content, event, distinct_id: visitor, properties });
  void fetch(config.dataset.host + '/i/v0/e/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true, redirect: 'error',
  }).catch(disabled);
}

function preferences(onAllow) {
  const panel = document.createElement('aside');
  panel.className = 'analytics-choice';
  panel.setAttribute('aria-label', 'Analytics preferences');
  function edit() {
    panel.innerHTML = `<div>Allow optional analytics?</div>
      <p>PostHog receives a random browser ID, usage events and your IP for location estimates.
      No forms, payment details or checkout links.</p>
      <button class="btn secondary small" type="button" value="no">Decline</button>
      <button class="btn secondary small" type="button" value="yes">Allow</button>`;
  }
  function collapse() {
    panel.innerHTML = '<button type="button" class="btn ghost small" value="edit">Analytics preferences</button>';
  }
  panel.addEventListener('click', e => {
    const choice = e.target.closest('button')?.value;
    if (choice === 'edit') return edit();
    if (!['yes', 'no'].includes(choice)) return;
    try {
      const previous = localStorage.getItem(preference);
      localStorage.setItem(preference, choice);
      if (choice === 'yes' && previous !== 'yes') onAllow();
      if (choice === 'no') {
        localStorage.removeItem(visitorKey);
        sessionStorage.removeItem(visitKey);
      }
      collapse();
    } catch { panel.remove(); }
  });
  if (localStorage.getItem(preference)) collapse();
  else edit();
  document.body.append(panel);
}

export function startAnalytics() {
  const config = document.querySelector('meta[name="matchline-analytics"]');
  if (!config || !['/', '/demo'].includes(location.pathname) || !permitted()) return disabled;
  const demo = location.pathname === '/demo';
  const page = demo ? 'demo' : location.hash && !['#how', '#example', '#faq'].includes(location.hash)
    ? 'workspace' : 'landing';
  function track(event) {
    try { send(config, event, page); } catch { /* Storage may be blocked. */ }
  }
  function opened() {
    track('$pageview');
    if (demo) track('demo_opened');
  }
  try {
    preferences(opened);
    if (localStorage.getItem(preference) === 'yes') opened();
    window.addEventListener('pagehide', () => track('$pageleave'));
  } catch { return disabled; }
  return track;
}
