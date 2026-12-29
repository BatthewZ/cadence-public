import { type ReactNode } from "react";

import { type WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import { cn } from "@/web/util/style/style";

import { type MdInline, type MdNode, parseMarkdown } from "./parse";

const SAFE_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function sanitizeHref(rawHref: string): string | null {
  const href = rawHref.trim();
  if (href === "") return null;

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(href);
  if (!schemeMatch) return href;

  const protocol = `${schemeMatch[1].toLowerCase()}:`;
  return SAFE_LINK_PROTOCOLS.has(protocol) ? href : null;
}

function renderInline(nodes: MdInline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text":
        return node.value;

      case "strong":
        return <strong key={index}>{renderInline(node.children)}</strong>;

      case "em":
        return <em key={index}>{renderInline(node.children)}</em>;

      case "code":
        return <code key={index}>{node.value}</code>;

      case "mention":
        return (
          <span
            key={index}
            className="inline-flex items-center rounded px-1 py-0.5 text-fg-primary bg-primary/10 font-medium"
          >
            @{node.name}
          </span>
        );

      case "link": {
        const safeHref = sanitizeHref(node.href);
        const children = renderInline(node.children);
        if (safeHref === null) {
          return <span key={index}>{children}</span>;
        }
        return (
          <a key={index} href={safeHref} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      }

      default:
        return null;
    }
  });
}

function renderBlock(node: MdNode, index: number): ReactNode {
  switch (node.type) {
    case "heading": {
      const children = renderInline(node.children);
      switch (node.level) {
        case 1:
          return <h1 key={index}>{children}</h1>;
        case 2:
          return <h2 key={index}>{children}</h2>;
        case 3:
          return <h3 key={index}>{children}</h3>;
        case 4:
          return <h4 key={index}>{children}</h4>;
        case 5:
          return <h5 key={index}>{children}</h5>;
        case 6:
          return <h6 key={index}>{children}</h6>;
        default:
          return null;
      }
    }

    case "paragraph":
      return <p key={index}>{renderInline(node.children)}</p>;

    case "blockquote":
      return <blockquote key={index}>{renderInline(node.children)}</blockquote>;

    case "code_block":
      return (
        <pre key={index}>
          <code>{node.text}</code>
        </pre>
      );

    case "hr":
      return <hr key={index} />;

    case "list": {
      const items = node.items.map((item, itemIndex) => (
        <li key={itemIndex}>{renderInline(item)}</li>
      ));
      return node.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
    }

    default:
      return null;
  }
}

interface MarkdownProps {
  children: string;
  members?: WorkspaceMember[];
  density?: "comfortable" | "compact";
  className?: string;
}

export function Markdown({
  children,
  density = "comfortable",
  className,
}: MarkdownProps): React.JSX.Element {
  const nodes = parseMarkdown(children);

  return (
    <div className={cn("md", density === "compact" && "md--compact", className)}>
      {nodes.map((node, index) => renderBlock(node, index))}
    </div>
  );
}
