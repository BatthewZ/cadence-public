type NotifyCopy = (message: string, options: { variant: "success" | "error" }) => unknown;

export function copyMyVersion(text: string, toast: NotifyCopy): void {
  const copied = () => toast("Your version is on the clipboard.", { variant: "success" });
  const failed = () => toast("Couldn't copy to the clipboard.", { variant: "error" });
  try {
    navigator.clipboard.writeText(text).then(copied, failed);
  } catch {
    // navigator.clipboard is undefined outside secure contexts, so the call throws at once.
    failed();
  }
}
