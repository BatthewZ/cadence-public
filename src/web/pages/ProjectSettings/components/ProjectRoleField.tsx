import { PROJECT_ROLES, type ProjectRole, ROLE_LABELS } from "@/shared/types/roles";
import { Field, Label, Select } from "@/web/components/form";
import { Text } from "@/web/components/ui/Text";
import { PROJECT_ROLE_DESCRIPTIONS } from "@/web/util/role-display";

export function ProjectRoleField({
  id,
  label = "Role",
  value,
  onChange,
}: {
  id: string;
  label?: string;
  value: ProjectRole;
  onChange: (role: ProjectRole) => void;
}) {
  return (
    <Field>
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value as ProjectRole)}>
        {PROJECT_ROLES.map((role) => (
          <option key={role} value={role}>
            {ROLE_LABELS[role]}
          </option>
        ))}
      </Select>
      <Text variant="body-3" color="muted">
        {PROJECT_ROLE_DESCRIPTIONS[value]}
      </Text>
    </Field>
  );
}
