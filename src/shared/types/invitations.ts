export interface Invitation {
  id: string;
  email?: string;
  role: string;
  expiresAt?: string;
  createdAt?: string;
  workspace?: { id: string; name: string } | null;
  invitedBy?: { id: string; name: string; email: string } | null;
}
