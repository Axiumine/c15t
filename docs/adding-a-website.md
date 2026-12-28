<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 Axiumine -->

# Adding a website

1. **Dashboard, Admin, Sites, New.** Enter a name, a `siteKey` (e.g. `shop`, which cannot be changed later), the domains (`shop.example.com`, `www.shop.example.com`) and a [policy preset](#policy-presets). Enter each domain as a bare host name, without a port (see [D1](./decisions.md#d1-websites-reach-consent-api-over-a-private-path-and-there-is-no-public-consent-hostname)).
2. **Add two lines to that website's nginx vhost.** The dashboard shows them. Then run `sudo nginx -t && sudo systemctl reload nginx`.

   ```nginx
   server {
       server_name shop.example.com www.shop.example.com;
       set $c15t_site shop;
       include snippets/c15t.conf;
       # ...existing site config
   }
   ```

3. **Set up the Cloudflare zone** (see [D7](./decisions.md#d7-hosting-cloudflare-then-nginx-then-systemd-no-docker)). Add the Cache Rule that bypasses `/api/c15t/*`. Make sure no WAF or bot rule challenges that path. If Rocket Loader is on, exclude the banner script and every gated tag (see [Block scripts until consent](#block-scripts-until-consent)).
4. **Point the website's banner at the same origin.** This shows the banner. It blocks no script by itself, so also follow [Block scripts until consent](#block-scripts-until-consent).
   - React (`@c15t/react` v3): `<ConsentProvider options={{ mode: hosted({ backendURL: '/api/c15t' }) }}>`. Import `hosted` from `@c15t/react` too. c15t's own guides import from `c15t/react`.
   - Next.js (`@c15t/nextjs` v3): `export default defineConsentConfig({ backendURL: '/api/c15t' });` in `c15t.config.ts`. `withConsentManifest` in `next.config.ts` finds that file (see [c15t's Next.js quickstart](https://c15t.com/docs/frameworks/next/quickstart)). The Next.js server resolves this path against the request's `Host`. If the app answers any `Host`, use the full URL, such as `https://shop.example.com/api/c15t`.
   - Other framework packages: follow their c15t guide and use the same `/api/c15t` address.
   - No framework (WordPress, static HTML): `<script data-cfasync="false" src="/api/c15t/c15t.js" data-categories="measurement,marketing"></script>`. The Setup screen of the website shows this tag and tells the operator to list the categories the site really uses.
   - **Declare the categories your site uses.** Use a comma-separated list of c15t's category names: `functionality`, `experience`, `measurement`, `marketing` (`necessary` is always included). The tag above lists `measurement,marketing` only as a starting point, because sites do not store categories: change `data-categories` to match your page. c15t 3.1.0 infers the categories from the page itself (its gated scripts and this attribute), so a page that declares none records only `necessary`: "Accept All" is stored, but the opt-in rate per purpose stays empty in the dashboard. A framework package needs the same categories declared in its own configuration.
   - Server-side code: `createC15tClient({ baseUrl: `${CONSENT_API_URL}/s/shop`, apiKey })`.
5. **Check it.** `curl -sI https://shop.example.com/api/c15t/status` should return 200 with `cf-cache-status: BYPASS` or `DYNAMIC`.
6. **Assign users** to the website in Admin, Users.

## Block scripts until consent

**The banner blocks only what the website marks for it.** The banner tag shows the banner and saves the choice. It blocks no script by itself. Anything the page loads the normal way runs before the visitor chooses.

Put the banner tag on every page, with `data-categories` listing the categories the site uses:

```html
<script data-cfasync="false" src="/api/c15t/c15t.js" data-categories="measurement,marketing"></script>
```

Then mark each analytics, ad or other optional vendor:

- **Script.** Change its tag to `type="text/plain"` and name its category. Mark an inline snippet the same way.

  ```html
  <script type="text/plain" data-c15t-category="measurement" src="https://vendor.example/analytics.js"></script>
  ```

- **Iframe.** Move the URL from `src` to `data-src` and name its category.

  ```html
  <iframe data-src="https://vendor.example/embed" data-category="marketing" title="Video"></iframe>
  ```

- **Remove the original.** Delete the old tag. Turn off the CMS plugins and tag manager entries that add the same vendor. What they add loads the normal way, so it runs before consent.

Good to know:

- A marked script or iframe loads as soon as its category is allowed. With opt-in, that is after the visitor allows it. With opt-out, it is at once, until the visitor refuses. Where the preset asks the visitor nothing, such as `eu-opt-in` in the US, it is at once (see [Policy presets](#policy-presets)).
- Script optimizers can break gating. Exclude the banner tag and every gated tag from them. For Cloudflare Rocket Loader, add `data-cfasync="false"` to the tag, before `src`.
- If the banner tag has a `nonce`, give every gated script the same one, or it never runs.
- The [network blocker](https://c15t.com/docs/frameworks/html/network-blocker) is optional and off by default. It holds only `fetch` and `XMLHttpRequest` calls that match a rule you write. It does not block script tags, iframes or images.
- React and Next.js sites register vendor scripts in c15t's `scripts` list instead of marking tags: `options.scripts` on `ConsentProvider` ([React](https://c15t.com/docs/frameworks/react/scripts)), or `c15t.config.ts` ([Next.js](https://c15t.com/docs/frameworks/next/scripts)). Remove every other loader of the same vendor. Some vendor helpers, such as the Google Consent Mode ones, load before consent by default and only pass the choice to the vendor, so read the vendor's guide.

**Check it.** Test from a location where the site's preset asks visitors to opt in. Open the site in a private window with the browser's Network tab open. Click **Reject All**, then browse more pages. No analytics or ad request may go out, before or after the choice. Check a page from each template.

## Policy presets

A preset decides which consent rule a visitor gets, from the country and region Cloudflare reports. **The presets are starting points, not legal advice.** Which laws apply to a website, and what they require of it, is for you and your legal advisor to decide.

| Preset | Who is asked what |
|---|---|
| `eu-opt-in` (default) | EU, EEA, UK, Gibraltar and unknown locations: opt-in. Everywhere else: no banner |
| `eu-us-opt-out` | EU, EEA, UK, Gibraltar, Quebec and unknown locations: opt-in. The US privacy states: opt-out. Everywhere else: no banner |
| `global-preferences` | As `eu-us-opt-out`, but preferences stay reachable everywhere |
| `world-opt-in` | Every visitor, everywhere: opt-in |
| `world-minimum` | Each country c15t has a rule for gets that rule (below). Every other country: opt-out, no banner, preferences reachable |

"US privacy states" is c15t's list of 20 states. **Opt-in** means optional categories stay off until the visitor chooses. **Opt-out** means they are on until the visitor refuses.

`world-minimum` covers **only the countries c15t has rules for**. A country that is not listed here may still have a privacy law of its own.

- Opt-in: EU, EEA, UK, Gibraltar, unknown locations, Quebec, Switzerland, Turkey, Brazil, China, India, South Korea, Vietnam, Thailand, Indonesia, Philippines, Singapore, Malaysia, Brunei, Laos, Saudi Arabia and the United Arab Emirates.
- Opt-out with no banner: the US privacy states, Japan and Australia.
- Opt-out with a notice: Canada outside Quebec.

Where c15t offers both variants for a country (Japan and Australia, for example), `world-minimum` takes the opt-out one, which is only right for processing that does not need consent first.

The Global Privacy Control signal of a browser denies marketing and measurement in the US privacy states (`eu-us-opt-out`, `global-preferences`, `world-minimum`) and, with `world-opt-in`, everywhere. Other rules ignore it.

**US state and Quebec rules need the region.** Enable Cloudflare's **Add visitor location headers** Managed Transform on the zone; it adds `cf-region-code`. Without it, `eu-us-opt-out`, `global-preferences` and `world-minimum` ask every visitor from the US or Canada to opt in.

An **unknown location** is a request with no country header. Cloudflare sends `XX` when it has no country for an address and `T1` for Tor. `world-opt-in` and `world-minimum` ask those visitors to opt in, too; the other three presets treat both as countries without a rule, so they get no banner.

