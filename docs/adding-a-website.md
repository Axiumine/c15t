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

3. **Set up the Cloudflare zone** (see [D7](./decisions.md#d7-hosting-cloudflare-then-nginx-then-systemd-no-docker)). Add the Cache Rule that bypasses `/api/c15t/*`. Make sure no WAF or bot rule challenges that path. If Rocket Loader is on, exclude the banner script.
4. **Point the website's banner at the same origin.**
   - Framework packages (`@c15t/react`, `@c15t/nextjs`, ...): set `backendURL: '/api/c15t'`.
   - No framework (WordPress, static HTML): `<script src="/api/c15t/c15t.js" data-cfasync="false" data-categories="measurement,marketing"></script>`. The Setup screen of the website shows this tag and tells the operator to list the categories the site really uses.
   - **Declare the categories your site uses.** Use a comma-separated list of c15t's category names: `functionality`, `experience`, `measurement`, `marketing` (`necessary` is always included). The tag above lists `measurement,marketing` only as a starting point, because sites do not store categories: change `data-categories` to match your page. c15t 3.1.0 infers the categories from the page itself (its gated scripts and this attribute), so a page that declares none records only `necessary`: "Accept All" is stored, but the opt-in rate per purpose stays empty in the dashboard. A framework package needs the same categories declared in its own configuration.
   - Server-side code: `createC15tClient({ baseUrl: `${CONSENT_API_URL}/s/shop`, apiKey })`.
5. **Check it.** `curl -sI https://shop.example.com/api/c15t/status` should return 200 with `cf-cache-status: BYPASS` or `DYNAMIC`.
6. **Assign users** to the website in Admin, Users.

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

