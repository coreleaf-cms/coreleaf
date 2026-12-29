import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Badge } from "./components/badge.tsx";
import { Button } from "./components/button.tsx";
import { Combobox, filterOptions } from "./components/combobox.tsx";
import { EmptyState } from "./components/empty-state.tsx";
import { MoveButtons } from "./components/move-buttons.tsx";
import { RowActions } from "./components/row-actions.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/table.tsx";
import { Toolbar, ToolbarButton, ToolbarSeparator } from "./components/toolbar.tsx";
import { LocaleProvider } from "./locale.tsx";

describe("Button", () => {
  it("is a button of type button by default", () => {
    const html = renderToStaticMarkup(<Button>Save</Button>);
    expect(html).toContain('type="button"');
    expect(html).toContain("bg-accent");
  });

  it("renders its child with asChild", () => {
    const html = renderToStaticMarkup(
      <Button asChild variant="secondary">
        <a href="/admin">Back</a>
      </Button>,
    );
    expect(html).toMatch(/^<a [^>]*href="\/admin"/);
    expect(html).not.toContain('type="button"');
  });
});

describe("MoveButtons", () => {
  it("labels the buttons in the admin language and disables the impossible moves", () => {
    const html = renderToStaticMarkup(
      <LocaleProvider locale="es">
        <MoveButtons index={0} count={2} onMove={() => {}} itemLabel="Hotel 1" />
      </LocaleProvider>,
    );
    expect(html).toContain('aria-label="Subir: Hotel 1"');
    expect(html).toContain('aria-label="Bajar: Hotel 1"');
    expect(html.match(/disabled=""/g)).toHaveLength(1);
  });
});

describe("Toolbar", () => {
  it("is one toolbar with a single tab stop, and shows pressed buttons", () => {
    const html = renderToStaticMarkup(
      <Toolbar aria-label="Formatting">
        <ToolbarButton aria-label="Bold" aria-pressed>
          B
        </ToolbarButton>
        <ToolbarSeparator />
        <ToolbarButton aria-label="Italic">I</ToolbarButton>
      </Toolbar>,
    );
    expect(html).toMatch(/^<div[^>]*role="toolbar"[^>]*aria-label="Formatting"/);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("aria-pressed:bg-primary");
    expect(html).toContain("flex-nowrap");
    expect(html.match(/tabindex="0"/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });
});

describe("Combobox", () => {
  const options = [
    { value: "es-MX", label: "Español (México)", description: "Spanish (Mexico)" },
    { value: "en-US", label: "English (United States)" },
    { value: "pt-BR", label: "Português (Brasil)", keywords: "Portuguese" },
  ];

  it("finds options by any word of their label, description, keywords or value, without accents", () => {
    const values = (query: string) => filterOptions(options, query).map((o) => o.value);
    expect(values("")).toEqual(["es-MX", "en-US", "pt-BR"]);
    expect(values("espanol mex")).toEqual(["es-MX"]);
    expect(values("spanish")).toEqual(["es-MX"]);
    expect(values("portuguese")).toEqual(["pt-BR"]);
    expect(values("en-us")).toEqual(["en-US"]);
    expect(values("klingon")).toEqual([]);
  });

  it("is a combobox showing the chosen option, with its list box closed", () => {
    const html = renderToStaticMarkup(
      <Combobox options={options} value="es-MX" onChange={() => {}} emptyText="No matches" />,
    );
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('value="Español (México)"');
    expect(html).toMatch(/role="listbox" hidden=""/);
    expect(html).toContain('aria-selected="true"');
  });
});

/** A stand-in for one of lucide-react's icons. */
function Icon(props: { className?: string; "aria-hidden"?: boolean | "true" }) {
  return <svg {...props} />;
}

describe("Badge", () => {
  it("is its text, with its tone's colors and an icon hidden from assistive technology", () => {
    const html = renderToStaticMarkup(
      <Badge tone="success" icon={Icon}>
        Published
      </Badge>,
    );
    expect(html).toContain("Published");
    expect(html).toContain("bg-success-subtle");
    expect(html).toContain("text-success-text");
    expect(html).toContain('aria-hidden="true"');
  });

  it("is neutral by default, for roles", () => {
    expect(renderToStaticMarkup(<Badge>Editor</Badge>)).toContain("bg-muted");
  });
});

describe("Table", () => {
  it("is a table in a card; headings are column headers; numeric columns align to the end", () => {
    const html = renderToStaticMarkup(
      <Table aria-label="People">
        <TableHeader>
          <TableRow>
            <TableHead>Person</TableHead>
            <TableHead numeric>Posts</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Ana</TableCell>
            <TableCell numeric>12</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(html).toMatch(/^<div data-slot="table" class="[^"]*rounded-lg border/);
    expect(html).toContain('<table class="w-full border-collapse text-sm" aria-label="People">');
    expect(html.match(/scope="col"/g)).toHaveLength(2);
    expect(html).toMatch(/<th scope="col" class="[^"]*text-end[^"]*">Posts<\/th>/);
    expect(html).toMatch(/<td class="[^"]*text-end tabular-nums[^"]*">12<\/td>/);
  });
});

describe("EmptyState", () => {
  it("shows its sentence, its description and its action", () => {
    const html = renderToStaticMarkup(
      <EmptyState
        title="No posts yet."
        description="Write the first one."
        action={<Button>New post</Button>}
      />,
    );
    expect(html).toContain("No posts yet.");
    expect(html).toContain("Write the first one.");
    expect(html).toContain("New post");
  });
});

describe("RowActions", () => {
  it("is a menu button named after its row", () => {
    const html = renderToStaticMarkup(
      <RowActions
        label="Actions for About"
        actions={[{ label: "Delete", danger: true, onSelect: () => {} }]}
      />,
    );
    expect(html).toContain('aria-label="Actions for About"');
    expect(html).toContain('aria-haspopup="menu"');
  });
});
