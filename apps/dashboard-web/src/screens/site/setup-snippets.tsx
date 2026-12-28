// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import { CONSENT_CATEGORIES, type SiteDetail } from '@consent/shared';
import { CodeBlock } from '../../components/copy-button';
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/card';

const GATED_SCRIPT_EXAMPLE =
  '<script type="text/plain" data-c15t-category="measurement" src="https://vendor.example/analytics.js"></script>';

function GatedScripts() {
  return (
    <>
      <Alert variant="warning">
        <AlertTitle>The banner blocks only what you mark for it</AlertTitle>
        <AlertDescription>
          The banner tag blocks no script by itself. Change each analytics or ad script to a gated
          tag, as below. Give each iframe <code className="font-mono">data-src</code> and{' '}
          <code className="font-mono">data-category</code> instead of{' '}
          <code className="font-mono">src</code>. Remove the original tags and CMS plugins: anything
          loaded the normal way runs before consent. Gated scripts run at once for visitors who are
          not asked to opt in.
        </AlertDescription>
      </Alert>
      <CodeBlock title="Gated script example" code={GATED_SCRIPT_EXAMPLE} />
    </>
  );
}

export function SetupSnippets({ site }: Readonly<{ site: SiteDetail }>) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connect the website</CardTitle>
        <CardDescription>
          Add the two nginx lines to this website's server block, then run{' '}
          <code className="font-mono text-xs">sudo nginx -t && sudo systemctl reload nginx</code>.
          The banner then reaches the platform at the same origin, under{' '}
          <code className="font-mono text-xs">{site.setup.backendUrl}</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        <CodeBlock title="nginx" code={site.setup.nginx} />
        <CodeBlock title="Banner script tag" code={site.setup.scriptTag} />
        <p className="text-xs text-muted-foreground">
          <code className="font-mono">data-categories</code> lists the consent categories the banner
          offers. Replace the values with the categories your website really uses (
          {CONSENT_CATEGORIES.filter((category) => category !== 'necessary').join(', ')};{' '}
          <code className="font-mono">necessary</code> is always included). Without it, "Accept All"
          on a page with no tagged scripts records only <code className="font-mono">necessary</code>
          , and the opt-in rate per purpose on the Stats page stays empty.
        </p>
        <GatedScripts />
        <CodeBlock title="Server-side client" code={site.setup.serverClient} />
        <p className="text-xs text-muted-foreground">
          Framework packages replace the script tag. With{' '}
          <code className="font-mono">@c15t/react</code>, set{' '}
          <code className="font-mono">{`mode: hosted({ backendURL: '${site.setup.backendUrl}' })`}</code>{' '}
          in the <code className="font-mono">options</code> of{' '}
          <code className="font-mono">ConsentProvider</code>. With{' '}
          <code className="font-mono">@c15t/nextjs</code>, set{' '}
          <code className="font-mono">backendURL: '{site.setup.backendUrl}'</code> in{' '}
          <code className="font-mono">c15t.config.ts</code>. Register vendor scripts in c15t's{' '}
          <code className="font-mono">scripts</code> list. The server-side client reads its API key
          from the environment.
        </p>
      </CardContent>
    </Card>
  );
}
