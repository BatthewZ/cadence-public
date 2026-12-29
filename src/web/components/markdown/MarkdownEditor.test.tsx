import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { MarkdownEditor } from "./MarkdownEditor";

function ControlledEditor(props: {
  initial?: string;
  onChange?: (v: string) => void;
  disabled?: boolean;
  collapsible?: boolean;
}) {
  const [value, setValue] = useState(props.initial ?? "");
  return (
    <MarkdownEditor
      value={value}
      onChange={(v) => {
        setValue(v);
        props.onChange?.(v);
      }}
      disabled={props.disabled}
      collapsible={props.collapsible}
    />
  );
}

describe("MarkdownEditor", () => {
  it("propagates typed text through onChange", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(v: string) => void>();
    render(<ControlledEditor onChange={onChange} />);

    const textarea = screen.getByRole("textbox");
    await user.type(textarea, "hi");

    expect(onChange).toHaveBeenCalled();
    expect(textarea).toHaveValue("hi");
  });

  it("wraps the current selection in ** when Bold is clicked", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(v: string) => void>();
    render(<ControlledEditor initial="bold" onChange={onChange} />);

    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox");
    textarea.focus();
    textarea.setSelectionRange(0, 4);

    await user.click(screen.getByRole("button", { name: "Bold" }));

    expect(onChange).toHaveBeenLastCalledWith("**bold**");
    expect(textarea).toHaveValue("**bold**");
  });

  it("renders the markdown in the Preview tab", async () => {
    const user = userEvent.setup();
    const { container } = render(<ControlledEditor initial={"# Title"} />);

    await user.click(screen.getByRole("button", { name: "Preview" }));

    const heading = container.querySelector(".md h1");
    expect(heading).not.toBeNull();
    expect(heading).toHaveTextContent("Title");
  });

  it("shows a muted placeholder in Preview when there is nothing to preview", async () => {
    const user = userEvent.setup();
    render(<ControlledEditor initial="   " />);

    await user.click(screen.getByRole("button", { name: "Preview" }));

    expect(screen.getByText("Nothing to preview")).toBeInTheDocument();
  });

  it("disables the textarea when disabled", () => {
    render(<ControlledEditor initial="x" disabled />);
    expect(screen.getByRole("textbox")).toBeDisabled();
  });

  it("hides the toolbar in collapsible mode until the textarea is focused", async () => {
    const user = userEvent.setup();
    render(<ControlledEditor collapsible />);

    expect(screen.queryByRole("button", { name: "Bold" })).toBeNull();
    expect(screen.getByRole("textbox")).toBeInTheDocument();

    await user.click(screen.getByRole("textbox"));
    expect(screen.getByRole("button", { name: "Bold" })).toBeInTheDocument();
  });

  it("shows the toolbar immediately in collapsible mode when a draft already exists", () => {
    render(<ControlledEditor collapsible initial="draft" />);
    expect(screen.getByRole("button", { name: "Bold" })).toBeInTheDocument();
  });

  it("collapses out of Preview when a collapsible editor is cleared (post-submit)", async () => {
    const user = userEvent.setup();

    function Host() {
      const [value, setValue] = useState("hello");
      return (
        <>
          <MarkdownEditor collapsible value={value} onChange={setValue} />
          <button type="button" onClick={() => setValue("")}>
            submit
          </button>
        </>
      );
    }

    render(<Host />);
    await user.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.getByText("hello")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "submit" }));

    expect(screen.queryByText("Nothing to preview")).toBeNull();
    expect(screen.queryByRole("button", { name: "Bold" })).toBeNull();
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("applies the Bold keyboard shortcut to the selection", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(v: string) => void>();
    render(<ControlledEditor initial="word" onChange={onChange} />);

    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox");
    textarea.focus();
    textarea.setSelectionRange(0, 4);

    await user.keyboard("{Control>}b{/Control}");

    expect(onChange).toHaveBeenLastCalledWith("**word**");
  });
});
