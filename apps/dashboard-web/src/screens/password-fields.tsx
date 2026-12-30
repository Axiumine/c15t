// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import type { FieldErrors, UseFormRegister } from 'react-hook-form';
import { Field, fieldProps } from '../components/form-field';
import { PasswordInput } from '../components/password-input';
import type { PasswordForm } from './password-form';

export function PasswordFields({
  errors,
  register,
}: Readonly<{
  errors: FieldErrors<PasswordForm>;
  register: UseFormRegister<PasswordForm>;
}>) {
  return (
    <>
      <Field id="current-password" label="Current password" error={errors.currentPassword?.message}>
        <PasswordInput
          {...fieldProps('current-password', errors.currentPassword?.message)}
          {...register('currentPassword')}
          autoComplete="current-password"
        />
      </Field>
      <Field id="new-password" label="New password" error={errors.newPassword?.message}>
        <PasswordInput
          {...fieldProps('new-password', errors.newPassword?.message)}
          {...register('newPassword')}
          autoComplete="new-password"
        />
      </Field>
      <Field
        id="confirm-password"
        label="Repeat new password"
        error={errors.confirmPassword?.message}
      >
        <PasswordInput
          {...fieldProps('confirm-password', errors.confirmPassword?.message)}
          {...register('confirmPassword')}
          autoComplete="new-password"
        />
      </Field>
    </>
  );
}
