// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import { Eye, EyeOff } from 'lucide-react';
import { type ComponentProps, useState } from 'react';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Input } from './ui/input';

/** A password input with an eye button that shows or hides what is typed. */
export function PasswordInput({
  className,
  ...props
}: Readonly<Omit<ComponentProps<'input'>, 'type'>>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      {/* A shown password is a text field: keep it away from spell checkers and auto-capitals. */}
      <Input
        {...props}
        className={cn('pr-10', className)}
        type={visible ? 'text' : 'password'}
        spellCheck={false}
        autoCapitalize="none"
      />
      {/* The name stays the same; `aria-pressed` carries the state. */}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute top-0 right-0"
        aria-label="Show password"
        aria-controls={props.id}
        aria-pressed={visible}
        onClick={() => setVisible((shown) => !shown)}
      >
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </Button>
    </div>
  );
}
