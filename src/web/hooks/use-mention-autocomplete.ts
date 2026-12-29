import {
  type ChangeEvent,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";

const MIRROR_STYLE_PROPS = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "letterSpacing",
  "lineHeight",
  "textTransform",
  "wordSpacing",
  "textIndent",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "boxSizing",
] as const;

function getCaretCoordinates(
  textarea: HTMLTextAreaElement,
  position: number
): { top: number; left: number } {
  const mirror = document.createElement("div");
  const computed = getComputedStyle(textarea);

  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.style.overflow = "hidden";
  mirror.style.width = computed.width;

  for (const prop of MIRROR_STYLE_PROPS) {
    mirror.style[prop] = computed[prop];
  }

  const textBefore = textarea.value.substring(0, position);
  const textNode = document.createTextNode(textBefore);
  mirror.appendChild(textNode);

  const marker = document.createElement("span");
  marker.textContent = "​";
  mirror.appendChild(marker);

  document.body.appendChild(mirror);

  const top = marker.offsetTop - textarea.scrollTop;
  const left = marker.offsetLeft;

  document.body.removeChild(mirror);

  return { top, left };
}

export interface UseMentionAutocompleteOptions {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  members: WorkspaceMember[];
}

export interface UseMentionAutocompleteResult {
  menuOpen: boolean;
  menuPosition: { top: number; left: number };
  filtered: WorkspaceMember[];
  activeIndex: number;
  setActiveIndex: (index: number) => void;
  menuRef: RefObject<HTMLDivElement | null>;
  insertMention: (member: WorkspaceMember) => void;
  handleChange: (e: ChangeEvent<HTMLTextAreaElement>) => void;
  handleKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

export function useMentionAutocomplete({
  textareaRef,
  value,
  onChange,
  members,
}: UseMentionAutocompleteOptions): UseMentionAutocompleteResult {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [mentionStart, setMentionStart] = useState(-1);
  const menuRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(
    () => members.filter((m) => m.user.name.toLowerCase().includes(query.toLowerCase())),
    [members, query]
  );

  const closeMention = useCallback(() => {
    setMenuOpen(false);
    setQuery("");
    setMentionStart(-1);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    function handleClick(e: MouseEvent) {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        textareaRef.current &&
        !textareaRef.current.contains(e.target as Node)
      ) {
        closeMention();
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [menuOpen, closeMention, textareaRef]);

  const insertMention = useCallback(
    (member: WorkspaceMember) => {
      const textarea = textareaRef.current;
      if (!textarea || mentionStart < 0) return;

      const name = member.user.name;
      const mention = name.includes(" ") ? `@"${name}" ` : `@${name} `;
      const before = value.substring(0, mentionStart);
      const after = value.substring(textarea.selectionStart);
      const newValue = before + mention + after;

      onChange(newValue);
      closeMention();

      requestAnimationFrame(() => {
        const cursorPos = before.length + mention.length;
        textarea.focus();
        textarea.setSelectionRange(cursorPos, cursorPos);
      });
    },
    [textareaRef, mentionStart, value, onChange, closeMention]
  );

  const handleChange = useCallback(
    (e: ChangeEvent<HTMLTextAreaElement>) => {
      const newValue = e.target.value;
      onChange(newValue);

      const textarea = e.target;
      const cursorPos = textarea.selectionStart;

      const textBeforeCursor = newValue.substring(0, cursorPos);
      const lastAtIndex = textBeforeCursor.lastIndexOf("@");

      if (lastAtIndex === -1) {
        closeMention();
        return;
      }

      const textAfterAt = textBeforeCursor.substring(lastAtIndex + 1);

      if (textAfterAt.includes("\n") || textAfterAt.length > 30) {
        closeMention();
        return;
      }

      if (lastAtIndex > 0 && !/\s/.test(newValue[lastAtIndex - 1])) {
        closeMention();
        return;
      }

      const currentQuery = textAfterAt;

      const hasMatches = members.some((m) =>
        m.user.name.toLowerCase().includes(currentQuery.toLowerCase())
      );

      if (hasMatches && currentQuery.length >= 0) {
        setMentionStart(lastAtIndex);
        if (currentQuery !== query) setActiveIndex(0);
        setQuery(currentQuery);
        setMenuOpen(true);

        const MENU_WIDTH = 280;
        const coords = getCaretCoordinates(textarea, lastAtIndex);
        const maxLeft = Math.max(0, textarea.clientWidth - MENU_WIDTH);
        setMenuPosition({
          top: coords.top + parseInt(getComputedStyle(textarea).lineHeight || "20"),
          left: Math.min(coords.left, maxLeft),
        });
      } else {
        closeMention();
      }
    },
    [onChange, members, query, closeMention]
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!menuOpen || filtered.length === 0) return false;

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          setActiveIndex((i) => (i + 1) % filtered.length);
          return true;
        case "ArrowUp":
          e.preventDefault();
          setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
          return true;
        case "Enter":
        case "Tab":
          e.preventDefault();
          insertMention(filtered[activeIndex]);
          return true;
        case "Escape":
          e.preventDefault();
          closeMention();
          return true;
        default:
          return false;
      }
    },
    [menuOpen, filtered, activeIndex, insertMention, closeMention]
  );

  return {
    menuOpen,
    menuPosition,
    filtered,
    activeIndex,
    setActiveIndex,
    menuRef,
    insertMention,
    handleChange,
    handleKeyDown,
  };
}
