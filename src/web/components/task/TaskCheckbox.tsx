import { type ComponentPropsWithRef, forwardRef, useCallback } from "react";

import { cn } from "@/web/util/style/style";

type TaskCheckboxProps = {
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  size?: "sm" | "md";
} & Omit<ComponentPropsWithRef<"input">, "type" | "onChange" | "size">;

const sizeConfig = {
  sm: { svg: 20, radius: 8, center: 10 },
  md: { svg: 24, radius: 10, center: 12 },
} as const;

const CHECK_PATH = "M7 12.5l3 3 7-7";

export const TaskCheckbox = forwardRef<HTMLInputElement, TaskCheckboxProps>(function TaskCheckbox(
  { checked = false, onChange, disabled = false, size = "md", className, ...props },
  ref
) {
  const { svg } = sizeConfig[size];

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onChange?.(e.target.checked);
    },
    [onChange]
  );

  return (
    <label
      className={cn(
        "task-checkbox",
        checked && "task-checkbox--checked",
        disabled && "task-checkbox--disabled",
        className
      )}
    >
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        onChange={handleChange}
        disabled={disabled}
        className="task-checkbox__input"
        {...props}
      />
      <svg
        className="task-checkbox__svg"
        width={svg}
        height={svg}
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <circle className="task-checkbox__circle" cx={12} cy={12} r={10} />
        <path className="task-checkbox__check" d={CHECK_PATH} />
      </svg>
    </label>
  );
});
