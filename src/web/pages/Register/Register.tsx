import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { registerSchema } from "@/shared/schemas/auth";
import { AuthForm, type AuthFormFieldProps } from "@/web/components/auth";
import {
  Field,
  FieldError,
  Input,
  Label,
  PasswordInput,
  PasswordRequirements,
} from "@/web/components/form";
import { Stack } from "@/web/components/layout";
import { Alert, Text } from "@/web/components/ui";
import { signUp } from "@/web/lib/auth/auth-client";
import { safeRedirectPath } from "@/web/lib/auth/safe-redirect";

export function Register() {
  const [searchParams] = useSearchParams();
  const redirectPath = safeRedirectPath(searchParams.get("redirect"));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  return (
    <AuthForm
      title="Create Account"
      schema={registerSchema}
      getFormData={() => ({ name, email, password, confirmPassword })}
      submitLabel="Create Account"
      loadingLabel="Creating account..."
      onSubmit={async (_data, { setError }) => {
        const { error: signUpError } = await signUp.email({
          name,
          email,
          password,
          callbackURL: redirectPath,
        });

        if (signUpError) {
          setError(signUpError.message ?? "Failed to register");
          return;
        }

        return {
          success: true as const,
          message: (
            <Stack gap="r4">
              <Alert variant="success">
                <Stack gap="r6">
                  <span>Account created. We've sent a verification link to:</span>
                  <strong className="break-all">{email}</strong>
                  <span>You'll need it before you can sign in.</span>
                </Stack>
              </Alert>
              <Text variant="body-2" color="secondary" className="text-center">
                Already verified?{" "}
                <Link to="/login" className="link">
                  Sign In
                </Link>
              </Text>
            </Stack>
          ),
        };
      }}
      footer={
        <Text variant="body-2" color="secondary" className="text-center">
          Already have an account?{" "}
          <Link to="/login" className="link">
            Sign In
          </Link>
        </Text>
      }
    >
      {({ fieldErrors, clearFieldError }: AuthFormFieldProps) => (
        <>
          <Field>
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                clearFieldError("name");
              }}
              error={!!fieldErrors.name}
              required
            />
            <FieldError>{fieldErrors.name}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                clearFieldError("email");
              }}
              error={!!fieldErrors.email}
              required
            />
            <FieldError>{fieldErrors.email}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="password">Password</Label>
            <PasswordInput
              id="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                clearFieldError("password");
              }}
              error={!!fieldErrors.password}
              required
            />
            <FieldError>{fieldErrors.password}</FieldError>
            {password.length > 0 && <PasswordRequirements password={password} />}
          </Field>

          <Field>
            <Label htmlFor="confirmPassword">Confirm Password</Label>
            <PasswordInput
              id="confirmPassword"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                clearFieldError("confirmPassword");
              }}
              error={!!fieldErrors.confirmPassword}
              required
            />
            <FieldError>{fieldErrors.confirmPassword}</FieldError>
          </Field>

          <Text variant="body-3" color="secondary" className="leading-snug">
            Review our{" "}
            <Link to="/terms" target="_blank" rel="noopener noreferrer" className="link">
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="link">
              Privacy Policy
            </Link>
            . You&apos;ll be asked to accept them when you first sign in.
          </Text>
        </>
      )}
    </AuthForm>
  );
}

export default Register;
