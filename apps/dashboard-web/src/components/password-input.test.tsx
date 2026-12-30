// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { PasswordInput } from './password-input';

test('hides the password until the eye button is pressed, and hides it again', async () => {
  const user = userEvent.setup();
  render(<PasswordInput id="secret" aria-label="Secret" />);
  const input = screen.getByLabelText('Secret');
  const toggle = screen.getByRole('button', { name: 'Show password' });
  await user.type(input, 'correct horse');

  expect(input).toHaveAttribute('type', 'password');
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(toggle).toHaveAttribute('aria-controls', 'secret');

  await user.click(toggle);
  expect(input).toHaveAttribute('type', 'text');
  expect(input).toHaveAttribute('spellcheck', 'false');
  expect(input).toHaveValue('correct horse');
  expect(toggle).toHaveAttribute('aria-pressed', 'true');

  await user.click(toggle);
  expect(input).toHaveAttribute('type', 'password');
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test('the eye button does not submit the form around it', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  render(
    <form onSubmit={onSubmit}>
      <PasswordInput aria-label="Secret" />
    </form>,
  );

  await user.click(screen.getByRole('button', { name: 'Show password' }));
  expect(onSubmit).not.toHaveBeenCalled();
});
