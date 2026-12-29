import { useEffect } from "react";

export function useForceDefaultTheme() {
  useEffect(() => {
    const previous = document.documentElement.getAttribute("data-theme");
    if (previous) {
      document.documentElement.removeAttribute("data-theme");
    }
    return () => {
      if (previous) {
        document.documentElement.setAttribute("data-theme", previous);
      }
    };
  }, []);
}
