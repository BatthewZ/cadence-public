import { type FormEvent, type ReactNode, useState } from "react";
import type { z } from "zod";

import { AuthLayout } from "@/web/components/auth/AuthLayout";
import { Stack } from "@/web/components/layout";
import { Alert, Button, Card, Text } from "@/web/components/ui";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useFieldErrors } from "@/web/hooks/use-field-errors";

export type AuthFormFieldProps = {
  fieldErrors: Record<string, string>;
  clearFieldError: (field: string) => void;
};

export type AuthSubmitResult = { success: true; message?: ReactNode } | void;

type AuthFormProps<TSchema extends z.ZodType> = {
  title: string;

  schema: TSchema;

  onSubmit: (
    data: z.infer<TSchema>,
    helpers: { setError: (msg: string) => void }
  ) => Promise<AuthSubmitResult>;

  submitLabel: string;

  loadingLabel: string;

  children: (props: AuthFormFieldProps) => ReactNode;

  description?: ReactNode;

  footer?: ReactNode;

  getFormData: () => Record<string, unknown>;
};

export function AuthForm<TSchema extends z.ZodType>({
  title,
  schema,
  onSubmit,
  submitLabel,
  loadingLabel,
  children,
  description,
  footer,
  getFormData,
}: AuthFormProps<TSchema>) {
  useDocumentTitle(title);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [successView, setSuccessView] = useState<ReactNode | null>(null);
  const { fieldErrors, clearFieldError, setFromZodError, resetFieldErrors } = useFieldErrors();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    resetFieldErrors();

    const result = schema.safeParse(getFormData());
    if (!result.success) {
      setFromZodError(result.error);
      return;
    }

    setLoading(true);
    try {
      const submitResult = await onSubmit(result.data as z.infer<TSchema>, {
        setError,
      });

      if (submitResult?.success && submitResult.message) {
        setSuccessView(submitResult.message);
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout>
      <Card className="w-full" padding="r2">
        <Stack gap="r3">
          <Text variant="h4" as="h1" className="text-center">
            {title}
          </Text>

          {successView ? (
            successView
          ) : (
            <>
              {description}

              <form noValidate onSubmit={(e) => void handleSubmit(e)}>
                <Stack gap="r4">
                  {children({ fieldErrors, clearFieldError })}

                  {error && <Alert variant="error">{error}</Alert>}

                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    className="w-full"
                    disabled={loading}
                  >
                    {loading ? loadingLabel : submitLabel}
                  </Button>
                </Stack>
              </form>

              {footer}
            </>
          )}
        </Stack>
      </Card>
    </AuthLayout>
  );
}
