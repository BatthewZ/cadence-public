import { Check, X } from "lucide-react";
import { type ComponentPropsWithRef, forwardRef, useMemo } from "react";

import { cn } from "@/web/util/style/style";

type PasswordRequirement = {
  label: string;
  test: (password: string) => boolean;
};

const DEFAULT_REQUIREMENTS: PasswordRequirement[] = [
  {
    label: "At least 8 characters",
    test: (pw) => pw.length >= 8,
  },
  {
    label: "Contains an uppercase letter",
    test: (pw) => /[A-Z]/.test(pw),
  },
  {
    label: "Contains a lowercase letter",
    test: (pw) => /[a-z]/.test(pw),
  },
  {
    label: "Contains a number",
    test: (pw) => /\d/.test(pw),
  },
];

type PasswordRequirementsProps = {
  password: string;
  requirements?: PasswordRequirement[];
} & Omit<ComponentPropsWithRef<"ul">, "children">;

export const PasswordRequirements = forwardRef<HTMLUListElement, PasswordRequirementsProps>(
  function PasswordRequirements(
    { password, requirements = DEFAULT_REQUIREMENTS, className, ...props },
    ref
  ) {
    const results = useMemo(
      () => requirements.map((req) => ({ ...req, met: req.test(password) })),
      [password, requirements]
    );

    return (
      <ul
        ref={ref}
        className={cn("password-requirements", className)}
        aria-label="Password requirements"
        {...props}
      >
        {results.map((req) => (
          <li
            key={req.label}
            className={cn(
              "password-requirements__item",
              req.met ? "password-requirements__item--met" : "password-requirements__item--unmet"
            )}
          >
            {req.met ? <Check size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}
            <span>{req.label}</span>
          </li>
        ))}
      </ul>
    );
  }
);
